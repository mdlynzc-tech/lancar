# Spec 03: stand-ins for the forecast and the energy engine

Prompt spec given to WorkBuddy. These are **stand-ins**: real, working, small versions that keep the demo whole until the owners' versions land (forecast: Shaqilah, energy: Lyn). Every output says "stand-in" in its own data.

Scope: **only the new files listed below**. Do not edit any existing file. Do not run git commands. Do not start a browser or a web server. No network access is needed.

## Files to create

```
web/standin/forecast_standin.py   trains and writes the three JSON files below
web/data/forecast.json            written by the script
web/data/roster.json              written by the script
web/data/forecast-report.json     written by the script (how good the forecast is)
web/standin/energy.js             window.LancarEnergy = { plan, kwh }
web/tests/check-energy.js         node checks for energy.js
```

## Part A: forecast stand-in (`forecast_standin.py`)

Python 3.9, standard library plus `numpy` only (no pandas, no scikit-learn). Run from the repo root: `python3 web/standin/forecast_standin.py`. Must finish in under 60 seconds and give the same output every run.

**Data.** `data/coffee-shop-sales-revenue.csv`, pipe-separated, 149,116 rows, columns `transaction_id|transaction_date|transaction_time|transaction_qty|store_id|store_location|...`. Use one outlet only: `store_location == "Hell's Kitchen"`. One row is one line item; several rows with the same date, time and store are one order. Count **orders per hour** (distinct date + time within the hour). Hours 06 to 20. Fill hours with no orders with 0. Dates run 2023-01-01 to 2023-06-30.

**Model.** Poisson regression fitted with iteratively reweighted least squares in numpy, with a small ridge penalty. Features: one-hot hour of day, one-hot day of week, hour x weekend interaction, a linear trend, and the mean orders for the same hour and weekday over the previous 4 weeks (log of 1 + value). No feature may use data from the day being predicted or later.

**Honest test.** Train on everything before the last 28 days; test on the last 28 days. Report, for the model and for a plain baseline (same hour, same weekday, one week earlier): MAE, WAPE (sum of absolute errors / sum of actuals) and bias. Also report how often the actual value falls inside the low–high band. Then refit on all the data for the final forecast.

**Band.** `low` and `high` are the 10th and 90th percentile, from the test residuals grouped by hour (ratio of actual to predicted), applied to the prediction.

**Output 1: `web/data/forecast.json`.** An object:
```json
{ "source": "stand-in", "trained_on": "Maven Roasters, Hell's Kitchen outlet, 2023-01-01 to 2023-06-30 (public CC0 data)",
  "note": "Stand-in until the forecast owner's model lands. Real model, real test, small feature set.",
  "rows": [ {"date":"2026-12-09","hour":12,"orders":41,"low":33,"high":50,"scenario":"base"}, ... ] }
```
Rows: 7 days starting 2026-12-09 (a Wednesday), hours 6 to 20, scenario `base`. The model predicts the 7 days that follow the end of the data, matched by weekday (2026-12-09 uses the Wednesday prediction). Then add the same 7 days again with scenario `mall_event`: orders, low and high multiplied by 1.8 for hours 11 to 15 only, rounded. The 1.8 is an assumption, not learned: say so in `note_mall_event`.

**Output 2: `web/data/roster.json`.** An object with `"source": "stand-in"`, the rule in a `rule` string, and `rows` for 2026-12-09, both scenarios: `{"scenario":"base","hour":12,"crew_needed":4,"crew_planned":4,"part_timers":0}`. Rule: `crew_needed = max(2, ceil(high / 14) + 1)` (one crew member handles about 14 orders an hour at the bar or till, plus one person for the floor), capped at 6. `crew_planned` is the full-time crew, 4 from 07:00 to 20:00 and 2 at 06:00. `part_timers = max(0, crew_needed - crew_planned)`. Add `over_rostered = max(0, crew_planned - crew_needed)`.

**Output 3: `web/data/forecast-report.json`.** `{ "source":"stand-in", "test_days":28, "test_from":…, "test_to":…, "model":{"mae":…,"wape":…,"bias":…}, "baseline_last_week":{…}, "band_coverage":…, "rows_train":…, "rows_test":…, "features":[…], "busiest_hours":[…top 3 hours of an average weekday…] }`.

The script prints a short summary of the report when it finishes.

## Part B: energy stand-in (`web/standin/energy.js`)

A plain `<script>` file, no `import`/`export`. It ends with `window.LancarEnergy = { plan, kwh, STANDIN: true };` and must also load in node (when `window` is undefined, use `globalThis`). No DOM use.

**Inputs.** `zoneStates` is a list of zone-state messages, oldest first, one every 2 simulated seconds (shape: `contract/zone-state.json`, already updated: seating zones carry `people`, `seats`, `tables_free`, `dirty_tables`; pickup carries `waiting_seat`; each sensor carries `zone`, `temp_c`, `ac` ("on" | "eco" | "off"), `setpoint_c`, `kw`, `kw_baseline`). `forecast` is a list of rows `{date, hour, orders, low, high, scenario}` for the current scenario.

**`plan(zoneStates, forecast)`** returns a list of actions for right now, in the shape of `contract/energy-plan.example.json`: `{zone, action, setpoint_c, reason}` with `action` one of `close | reopen | eco | off | precool | on`. Return an action only when it changes something (do not repeat "eco" for a zone that is already in eco). Rules, checked in this order, Seating B is the zone that closes:

1. **Rush coming.** A rush is coming when the forecast `orders` for the current hour or the next hour is 35 or more, or when the last message shows 2 or fewer clean tables free in Seating A. If a rush is coming and Seating B's AC is not `on`: `reopen` with setpoint 24 (reason says which trigger), which opens the zone and pre-cools it.
2. **Close.** If no rush is coming, Seating B has had 0 people for the last 5 minutes of messages, and Seating A has at least 3 clean tables free: `close` Seating B (setpoint stays 24). Only if it is not already closed. The caller tracks open/closed, so infer "already closed" from the AC mode or from an optional third argument `state = { closed: { seat_b: true } }`.
3. **Eco.** A closed, empty Seating B for 12 minutes: `eco`, setpoint 26.
4. **Off.** A closed, empty Seating B for 30 minutes and no rush in the forecast for the next 2 hours: `off`.
5. **Comfort guard.** Never `eco` or `off` a zone that has people in it. If any occupied zone is above 26 °C and its AC is not `on`: `on` with setpoint 24.
6. Queue, pickup and Seating A stay `on` during opening hours (this stand-in does not touch them).

Each reason is one short plain sentence a shop manager would understand, for example "Seating B empty for 12 minutes, no rush expected before 14:00".

**`kwh(log)`** returns `{ baseline, lancar }` in kWh: for each message, add every sensor's `kw_baseline` (baseline) and `kw` (lancar) times the 2-second step. Round to 3 decimals.

**`check-energy.js`** builds small hand-made message lists and checks: `kwh` on a 1-hour log of four units at 1.6 + 1.6 + 1.2 + 1.2 kW gives 5.6 baseline; a log with Seating B off gives a lower `lancar`; `close` appears after 5 empty minutes and not after 4; `eco` after 12; `off` after 30 only when the forecast is quiet; `reopen` when the forecast hour reaches 35; no `eco`/`off` while people are seated; no repeated actions. It prints `ALL CHECKS PASSED` and exits 0.

## Acceptance checks

1. `python3 web/standin/forecast_standin.py` runs clean and writes the three JSON files; all three parse; `forecast.json` has 7 x 15 x 2 rows; in the report the model's WAPE is lower than the baseline's (if it is not, say so plainly in your final message, do not hide it).
2. `node web/tests/check-energy.js` prints `ALL CHECKS PASSED`.
3. No file outside the list is created or changed.
