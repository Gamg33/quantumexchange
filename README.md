# Quantum Exchange
Unofficial Star Citizen market companion. Python standard-library server, SQLite, vanilla JS, Docker and GitHub Actions. No npm dependencies.

## Run
`docker compose up --build -d` then open http://localhost:8080. Or run `python3 app.py` directly. Optional UEX_TOKEN environment variable stays server-side. First sync requires internet. Data persists in data/ or Docker volume. No synthetic data presented as real.

## Pipeline
Push this directory to a GitHub repository with main branch. Actions validates syntax, tests collector with mocked API and route calculations, builds image and publishes to GHCR on main. To deploy, pull the published image on a server and run with persistent /app/data volume, reverse proxy and HTTPS. Hosting, DNS and automatic server rollout are not configured. Do not expose the development HTTP server directly to the internet; use a reverse proxy and production-grade server before public launch.

## Limitations
UEX community data: https://uexcorp.space/api/documentation/id/get_commodities_prices_all/ . Hourly snapshots retained 90 days; trend UI shows 7 days of locally collected averages, no historical backfill. Every price shows its age and a high, medium or low confidence label; see docs/DATA_SOURCES.md for the rules and source research. Routes use budget and capacity but do not enforce stock, container sizes, legality, system access or travel distances; duration and expenses are manual. The stock fields are stored but not used because semantics and freshness need live validation. Alerts are browser-only while open; fleet and ledger are browser-local. No user accounts, email notifications or multi-device sync. Public deployment needs rate limiting, authentication if adding private server-side data, monitoring, backups and load testing. API data is crowdsourced and can be stale. Game version is not supplied by bulk endpoint. No live integration test performed in restricted environment.
