# Data sources

Checked 2026-12-04. The aim is prices people can trust, so every source is judged on how fresh it is, how it's licensed, and whether we can tell good reports from bad ones.

## Primary: UEX Corp API 2.0

- Base URL: `https://api.uexcorp.uk/2.0/` ([docs](https://uexcorp.space/api/documentation/)).
- Terms: "You're welcome to use the UEX API in any project, open source or closed, free or paid." We credit UEX in the footer anyway.
- Quota: 172,800 requests a day (120 a minute). We call once an hour, so we use about 24 a day.
- Token: optional bearer token from [My Apps](https://uexcorp.space/api/apps). The price endpoints we use don't require one. Set `UEX_TOKEN` if you have one.
- Data is crowdsourced. UEX itself says it "may not reflect live servers".

Endpoints that matter to us:

| Endpoint | Refresh | What we use it for |
| --- | --- | --- |
| `commodities_prices_all` | hourly, 30 min cache | Every price at every terminal. Has `price_buy`/`price_sell` (latest report), `price_buy_avg`/`price_sell_avg`, stock fields, `status_buy`/`status_sell`, `container_sizes` and `date_modified`. **Used now.** |
| `commodities_raw_prices_all` | hourly, 30 min cache | Sell prices for raw (unrefined) ore at every terminal: `price_sell`, `price_sell_avg`, `date_modified`. **Used now** for the Mining tab. |
| `commodities` | per patch, 1 h cache | Flags per commodity: `is_raw`, `is_refined`, `is_mineral`, `is_extractable`, `is_illegal`, plus `id_parent`. **Used now** (refreshed daily) to tag ores, minerals and illegal goods. |
| `terminals` | per patch, 12 h cache | Star system, planet, orbit and `is_refinery` per terminal. **Used now** (refreshed daily) to show where to haul. |
| `commodities_prices_history` | hourly, 12 h cache | Per terminal and commodity history with `game_version`. Step 3 (charts) can backfill from this. |
| `commodities_routes` | hourly, 30 min cache | UEX's own route list with distance (Gm), user trade counts and game version. Useful as a cross-check for step 2. |
| `terminals_distances` | 12 h cache | Distance between two terminals in Gm. Needed for step 2 (profit per hour). |
| `terminals`, `commodities`, `vehicles` | | Location, legality and ship cargo data for step 2. Field lists not checked yet. |

What's missing: `commodities_prices_all` has no report count, no confidence score and no game version. So we work out confidence ourselves (below).

## Mining notes

- Raw ore and refined minerals are separate commodities in UEX, for example `Gold (Ore)` / `Gold` and `Quantainium (Raw)` / `Quantainium` (UEX's spelling). Each pair links both ways through `id_parent`; `is_raw` / `is_refined` say which is which. Gems such as Hadanite, Aphorite, Dolivine and Janalite are raw with no refined form.
- The Mining tab groups each pair into one entry and asks whether you hold raw or refined, so the names never need decoding. It lists every mineable commodity in UEX's list, including ones with no reported price yet.
- `terminals` (refreshed daily) gives each terminal's star system, planet, orbit and refinery flag, shown as the haul-to location.
- `commodities_raw_prices` (per terminal) has week and month min/max/avg plus `game_version`; useful later for ore trend charts.
- `refineries_yields` and `refineries_methods` exist but aren't read yet. They'd let us estimate whether refining is worth it.
- "What's moving" compares each terminal with itself 24 h ago and takes the median change, so a terminal starting or stopping reports doesn't fake a move.

## Cross-check candidate: SC Trade Tools

[sc-trade.tools](https://sc-trade.tools/) is a UEX partner with its own route calculations. I found no documented public API or terms of use, so it's not wired in. Next step: ask its maintainers whether we may use their data before building on it.

## Our quality rules (`quality.py`)

- **Freshness** from `date_modified`: fresh up to 24 h, aging 1 to 3 days, stale after 3 days.
- **Outlier**: the latest report is more than 25% away from the terminal's own average (the same tolerance UEX uses for commodities). Shown as ⚠ next to the price.
- **Confidence**: high = fresh and normal; medium = fresh but unusual, or aging; low = stale, unknown age, or aging and unusual.
- Routes take the weaker confidence of their two ends. By default they skip low-confidence prices.
- Reports with negative or unreadable prices, or no price at all, are dropped and counted.
- If our own hourly sync falls more than 2 hours behind, the site shows a warning banner. Failed syncs retry after 5 minutes, backing off to an hour.
- Trend charts only average reports that were fresh when collected.

## Not yet verified

- **No live test yet.** The cloud environment this was built in blocks `api.uexcorp.uk`, so field handling is tested against the documented response shape only. Run `python3 app.py` locally and check the first sync log line (`N rows, M rejected`).
- The thresholds (24 h, 3 days, 25%) are starting points. Tune them once we see real data.
- Game version: prices from before a patch can be wrong after it. `commodities_prices_history` has `game_version`, so we could flag reports from an older patch later.
