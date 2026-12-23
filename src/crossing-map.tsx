import { useEffect, useRef, useState } from 'react'
import L from 'leaflet'
import 'leaflet/dist/leaflet.css'
import type { Gate } from './domain.ts'
import type { PublicPosition } from './public-feed.ts'

type Props = {
  gates: Gate[]
  gateId: string
  positions: PublicPosition[]
  userPosition?: { latitude: number; longitude: number }
  onSelect: (id: string) => void
}

export default function CrossingMap({ gates, gateId, positions, userPosition, onSelect }: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<L.Map>(null)
  const gatesRef = useRef<L.LayerGroup>(null)
  const trainsRef = useRef<L.LayerGroup>(null)
  const locationRef = useRef<L.LayerGroup>(null)
  const initialGates = useRef(gates)
  const [tileError, setTileError] = useState(false)

  useEffect(() => {
    if (!container.current) return
    const map = L.map(container.current, { scrollWheelZoom: false })
    map.fitBounds(initialGates.current.map(({ latitude, longitude }) => [latitude, longitude]), { padding: [25, 25], maxZoom: 14 })
    const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
    }).addTo(map)
    tiles.on('tileerror', () => setTileError(true))
    tiles.on('load', () => {
      if (container.current?.querySelector('.leaflet-tile-loaded')) setTileError(false)
    })
    mapRef.current = map
    gatesRef.current = L.layerGroup().addTo(map)
    trainsRef.current = L.layerGroup().addTo(map)
    locationRef.current = L.layerGroup().addTo(map)
    return () => {
      map.remove()
      mapRef.current = null
    }
  }, [])

  useEffect(() => {
    const layer = gatesRef.current
    const map = mapRef.current
    if (!layer || !map) return
    layer.clearLayers()
    for (const gate of gates) {
      const selected = gate.id === gateId
      const icon = L.divIcon({ className: 'map-gate' + (selected ? ' map-gate-selected' : ''), iconSize: [22, 22] })
      const marker = L.marker([gate.latitude, gate.longitude], {
        icon, title: gate.id + ' ' + gate.locality, zIndexOffset: selected ? 900 : 0,
      }).addTo(layer)
      marker.on('click', () => onSelect(gate.id))
      marker.bindTooltip(plainText(gate.id + ' · ' + gate.locality))
      if (selected && !map.getBounds().pad(-0.1).contains(marker.getLatLng())) {
        map.panTo(marker.getLatLng(), { animate: false })
      }
    }
  }, [gates, gateId, onSelect])

  useEffect(() => {
    const layer = trainsRef.current
    if (!layer) return
    layer.clearLayers()
    for (const train of positions) {
      const icon = L.divIcon({ className: 'map-train', iconSize: [15, 15] })
      L.marker([train.latitude, train.longitude], {
        icon, title: train.number + ' ' + train.name + ' (estimated position)', zIndexOffset: 400,
      }).addTo(layer).bindTooltip(plainText(train.number + ' ' + train.name + ' · Estimated position'))
    }
  }, [positions])

  useEffect(() => {
    const layer = locationRef.current
    if (!layer) return
    layer.clearLayers()
    if (!userPosition) return
    L.circleMarker([userPosition.latitude, userPosition.longitude], {
      radius: 7, color: '#fff', weight: 2, fillColor: '#2389ff', fillOpacity: 1,
    }).addTo(layer).bindTooltip('Your location')
  }, [userPosition])

  return <>
    <div ref={container} className="crossing-map" aria-label="Street map of railway crossings and estimated train positions" />
    <div className="map-key">
      <span><i className="map-key-gate" /> Crossing</span>
      {positions.length > 0 ? <span><i className="map-key-train" /> Estimated train position</span> : <span>No recent nearby train positions</span>}
      {userPosition && <span><i className="map-key-user" /> Your location</span>}
    </div>
    {tileError && <p className="muted compact">Map tiles are unavailable. You can still select a crossing below.</p>}
  </>
}

function plainText(value: string) {
  const element = document.createElement('span')
  element.textContent = value
  return element
}
