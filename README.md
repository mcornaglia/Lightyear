# Lightyear (LY)

<p align="center">
  <img src="public/brand/lightyear-logo.png" alt="Project Logo" width="200">
</p>

A standalone, offline, self-hosted API workbench: organize projects and API collections, fire HTTP and WebSocket requests with a Play button or on a schedule, run concurrent or ramped execution lists with virtual users, monitor latency/status metrics, and call APIs protected by Microsoft Entra SSO.

## Run it

Requirements: Node.js 20+.

```bash
npm install          # first time only
npm run dev          # development mode  → http://localhost:3000
# or
npm run build        # production build
npm start            # production server → http://127.0.0.1:3000
```

All data (projects, collections, requests, runs, metrics, Entra config) lives locally in `data/`:
- `data/app.db` — SQLite database (auto-created and migrated on first start)
- `data/tree.json` — workspace hierarchy (projects, collections, views, topics, folders)
- `data/secret.key` — local encryption key for secret variables (override with `LIGHTYEAR_SECRET_KEY`)

Delete `data/` to reset everything. No cloud service or external database is required.

## Verification & scripts

```bash
npm run check        # TypeScript type-checking
npm test             # Vitest test suite
npm run build        # Production client + server bundle
npm start            # Launch standalone production server (PORT=3000 by default)
```

## Key features

- **Workspace hierarchy** — Projects → Collections / Application views → Topics → nested Folders → Requests (and payload instances), with drag & drop reorganization, project variables (`{{var}}`), encrypted secrets (`$$secret`), and color-coded environments.
- **Execution lists** — Run lists concurrently, sequentially, or ramped across virtual user profiles, with live progress, waterfall charts, run comparison, and CSV / Excel / HTML exports.
- **Metrics & Failed runs** — Latency percentiles (avg, min, max, p50, p95), status-class distribution, interactive zoom/asymptote charts, and a local failed-run triage view with Markdown report export.
- **Schedules** — Recurring API/collection runners built right into the local server.
- **Importers & Exporters** — Import OpenAPI 3.x (JSON/YAML), Postman Collection v2.x, native JSON, and pasted `curl` commands; export collections and recorded calls back as `curl`.
- **Microsoft Entra SSO & TLS** — Supports both confidential client (client secret) and public client (PKCE + refresh token) Entra flows, plus custom CA certificates and per-host TLS configuration.
- **Browser session auth** — Pick "Browser session" in a project/collection/folder's authentication, press **Authenticate** for the active environment and sign in once in Lightyear's own Edge/Chrome window (SSO and MFA work; the browser stays open and is reused by later sign-ins). As soon as the site is reached the cookies are captured, stored encrypted for that level and site in `data/browser-sessions.json`, and the dialog shows when they expire. They are sent with requests and renewed out of sight from the shared browser profile (`data/browser-profiles/lightyear`) when the server rejects them. Set `LIGHTYEAR_BROWSER` to use another browser executable.
