# BeatTheBogie

A standalone React and TypeScript dashboard for eight railway crossings on Guwahati’s Kamakhya–Narangi corridor. The public train board and street map work without API keys. Supabase is optional for storing shared gate reports and consuming a separate crossing prediction feed.

## Run locally

Requires Node.js 22.18+ and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Live train updates are the default. The source panel displays the feed publisher and exact publication time in India time, and lets you retry a failed request. To explore the separate simulator, select **Gate demo** near the top of the dashboard, or add `?demo=1` to the URL. Demo reports stay in browser memory for the current visit.

```sh
npm test
npm run build
npm run preview
```

Deploy the generated `dist/` directory to a static host. Supply optional Vite environment variables at build time. The dashboard works at a site root or a repository subpath. Browser geolocation requires HTTPS or localhost.

## Public railway and map data

The train board reads the [Bengawalk public Indian Railways GTFS-Realtime feed](https://blog.crola.dev/blog/tech/fossunited-updates/3) every three minutes while the tab is visible. The local Vite server proxies the default feed through the app origin. Static builds fetch it from the browser. It shows upcoming updates for Kamakhya, Guwahati Junction, and Narangi. Nearby map markers are estimated positions from that feed. When a fresh trip update provides times for two corridor stations, the dashboard estimates passing times between them and animates the projected position while the train is expected to be on that segment. The model uses the departure and arrival times when present, assumes even progress between stations, and suppresses estimates when updates expire. These estimates are separate from physical gate status and closure predictions. Feed and individual record timestamps control whether updates are shown. No current train data or commuter reports can confirm a crossing is clear.

The map uses [OpenStreetMap tiles](https://operations.osmfoundation.org/policies/tiles/) on demand, with attribution, and [Google Maps URLs](https://developers.google.com/maps/documentation/urls/get-started) for crossing and detour searches. No paid map subscription or map API key is needed. The app-provided gate coordinates and detour estimates are approximate. The map does not generate or verify a route that avoids a crossing.

To use a replacement browser-accessible GTFS-Realtime feed with compatible station and train IDs, set `VITE_GTFS_FEED_URL`. For higher traffic, serve a cached, corridor-filtered GTFS-Realtime feed to reduce load on the public provider.

## Connect Supabase

1. For an existing BeatTheBogie database, inspect its `rail_gates` and `live_corridor_trains` schemas first. The migration preserves existing rows and adds the report RPCs and an optional train observation timestamp. For a new Supabase project, it also creates baseline tables. Review the read policies before applying it to a database with customized access policies.
2. Apply `supabase/migrations/20261223000000_corridor_website.sql` using your usual migration workflow or Supabase SQL editor.
3. Copy `.env.example` to `.env.local`, set the project URL and publishable key, and restart Vite or rebuild. Keep service-role keys out of Vite variables. On a static host, set the same two build-time variables to enable shared reporting on the deployed site.
4. Optional crossing metadata comes from `rail_gates`. The eight built-in records fill missing crossing metadata, which lets a new project render the corridor even while the table is empty. Train positions come from `live_corridor_trains`.
5. Reports go through `btb_submit_report`, which validates crossing and status and enforces a shared ten-second cooldown per crossing. The dashboard displays the most recent report per crossing for ten minutes. Reports do not write to the legacy gate status fields. The dashboard refreshes its public data every 20 seconds and on reconnect or page focus.

## Configure the train worker

This worker is optional and separate from the public train board. If you have a compatible train telemetry source that supplies times and direction for your corridor prediction model, `backend/sync.mjs` can poll five configured services into Supabase. It expects a provider endpoint taking `train_no` and returning the GPS or station fields used by the original project.

For GitHub Actions, set these repository variables:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | Your project URL |
| `TRAIN_FEED_URL` | Your configured train provider endpoint |
| `BTB_ENABLE_SYNC` | `true` to enable the scheduled job |

Set `SUPABASE_SERVICE_ROLE_KEY` as a GitHub Actions secret. The job runs every five minutes when enabled and has a manual dispatch. For a one-off local run, supply the URL, feed endpoint, and service-role key as process environment variables, then run `node backend/sync.mjs`.

The worker retains provider observation timestamps when supplied. An unchanged untimestamped position keeps its previous observation time, and upstream failures leave prior data to expire on its own. The website excludes observations ten minutes old or older and reports uncertainty when none support a prediction. Train positions may be projected from station updates. Gate predictions and detour times are estimates. Follow the physical gate and on-site signals.

## Source layout

- `src/domain.ts` holds crossing fixtures, interpolation, predictions, and nearest-crossing selection.
- `src/data.ts` integrates Supabase reads and the reporting RPC.
- `src/public-feed.ts` decodes the public train feed and filters corridor stations and map positions.
- `src/crossing-map.tsx` renders the optional OpenStreetMap view.
- `src/main.tsx` renders the dashboard and its interactions.
- `backend/sync.mjs` is the optional server-side train job.
- `test/prediction.test.ts` covers the prediction logic and demo data.
