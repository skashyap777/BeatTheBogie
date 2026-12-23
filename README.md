# BeatTheBogie

A standalone React and TypeScript dashboard for eight railway crossings on Guwahati’s Kamakhya–Narangi corridor. Use the crossing picker, train diagram, optional browser location, detour estimates, and community reporting. The dashboard opens in demo mode when Supabase is unconfigured.

## Run locally

Requires Node.js 22.18+ and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Demo trains loop on the schematic and demo reports stay in browser memory for the current visit.

```sh
npm test
npm run build
npm run preview
```

Deploy the generated `dist/` directory to a static host. Supply the Vite environment variables at build time for a connected deployment. The dashboard works at a site root or a repository subpath. Browser geolocation requires HTTPS or localhost.

## Connect Supabase

1. For the existing BeatTheBogie database, inspect its `rail_gates` and `live_corridor_trains` schemas first. The migration preserves existing rows and adds the report RPCs and an optional train observation timestamp. For a new Supabase project, it also creates baseline tables. Review the read policies before applying it to a database with customized access policies.
2. Apply `supabase/migrations/20261223000000_corridor_website.sql` using your usual migration workflow or Supabase SQL editor.
3. Copy `.env.example` to `.env.local`, set the project URL and publishable key, and restart Vite or rebuild. Never use a service-role key as a Vite variable.
4. Optional crossing metadata comes from `rail_gates`. The eight built-in records fill missing crossing metadata, which lets a new project render the corridor even while the table is empty. Train positions come from `live_corridor_trains`.
5. Reports go through `btb_submit_report`, which validates crossing and status and enforces a shared ten-second cooldown per crossing. The dashboard displays the most recent report per crossing for ten minutes. Reports do not write to the legacy gate status fields. The dashboard refreshes its public data every 20 seconds and on reconnect or page focus.

## Configure the train worker

If an existing sync already supplies compatible train rows, keep using it. Otherwise, the included `backend/sync.mjs` polls five services and updates the train table. It expects a provider endpoint taking `train_no` and returning the GPS or station fields used by the original project.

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
- `src/data.ts` integrates public Supabase reads and the reporting RPC.
- `src/main.tsx` renders the dashboard and its interactions.
- `backend/sync.mjs` is the optional server-side train job.
- `test/prediction.test.ts` covers the prediction logic and demo data.
