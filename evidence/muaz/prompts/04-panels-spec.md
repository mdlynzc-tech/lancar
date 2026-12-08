# Spec 04: four dashboard panels (plan-ahead, door screen, heatmap, journey)

Prompt spec given to WorkBuddy. Scope: **only the new files listed below**. Do not edit any existing file. Do not run git commands. Do not start a browser, a web server or DevTools: test the pure functions with `node`, and I check the rendering myself.

## Ground rules

- Plain HTML, CSS and JavaScript. No build step, no framework, no CDN, no chart library, no external fonts. Charts are hand-written inline SVG.
- Classic `<script>` files, one global each. Each also loads in node (when `window` is undefined, attach to `globalThis`); DOM is touched only inside `mount`.
- Every panel is `Thing.mount(rootElement, options)` and writes only inside `rootElement`.
- Reuse the CSS variables already defined in `web/css/app.css` (`--bg --panel --text --muted --line --accent --accent-soft --ok --ok-bg --busy --busy-bg --spill --spill-bg`) and its classes `.panel`, `.note`, `.tag`, `.btn`, `.pill`. New rules go in `web/css/panels.css`, every selector prefixed `.pl-`.
- Look: light, calm, plain. System font, one accent colour, thin borders, tabular figures. No gradients, no glow, no emoji, no stock phrases, no exclamation marks. Words a shop manager would use.
- Anything not measured from real hardware carries a visible small label: `simulated` or `stand-in`.

## The live feed

Panels get `options.bus`. `bus.subscribe("zone-state", fn)` calls `fn(msg)` every 2 simulated seconds (30 times per real second at normal speed, so never rebuild the DOM per message: keep numbers in memory and redraw at most 4 times a second with `requestAnimationFrame`). `msg` is the shape of `contract/zone-state.json`:

```json
{"t":"2026-12-09T12:31:05+08:00","outlet":"demo-1","source":"simulated",
 "zones":[{"id":"queue","people":7,"in_total":96,"dwell_s":240},
          {"id":"pickup","people":5,"in_total":88,"drinks_waiting":4,"waiting_seat":1},
          {"id":"seat_a","people":3,"in_total":25,"seats":12,"tables_free":0,"dirty_tables":3},
          {"id":"seat_b","people":0,"in_total":14,"seats":10,"tables_free":5,"dirty_tables":0}],
 "sensors":[{"zone":"seat_b","temp_c":23.1,"rh":58,"co2_ppm":640,"ac":"on","setpoint_c":24,"kw":1.6,"kw_baseline":1.6}]}
```
`in_total` is a line-crossing count: people who have walked into that zone since opening. Every customer comes alone and takes one table. Seating A has 6 tables, Seating B has 5. The queue has room for 8 people.

## Files to create

```
web/js/plan.js       window.LancarPlan      the Plan-ahead tab
web/js/door.js       window.LancarDoor      the door screen
web/js/heat.js       window.LancarHeat      the space-use heatmap
web/js/journey.js    window.LancarJourney   the visitor journey view
web/door.html        the door screen alone, full window, for a second display
web/css/panels.css
web/tests/check-panels.js   node checks for the pure functions
```

## 1. Plan-ahead tab (`plan.js`)

`LancarPlan.mount(root, { forecast, roster, report, onApprove })`. The three data objects are already loaded by the caller (shapes below). `LancarPlan.load(basePath)` fetches `data/forecast.json`, `data/roster.json`, `data/forecast-report.json` relative to `basePath` and resolves `{forecast, roster, report}`; on any failure it resolves `null` and `mount(root, null)` shows one line: "Forecast data has not loaded."

```json
forecast: {"source":"stand-in","trained_on":"…","note":"…","note_mall_event":"…",
           "rows":[{"date":"2026-12-09","hour":12,"orders":41,"low":33,"high":50,"scenario":"base"}, …]}   // 7 days x hours 6–20 x scenarios base, mall_event
roster:   {"source":"stand-in","rule":"…",
           "rows":[{"scenario":"base","hour":12,"crew_needed":4,"crew_planned":4,"part_timers":0,"over_rostered":0}, …]}   // 2026-12-09 only
report:   {"source":"stand-in","test_days":28,"test_from":"…","test_to":"…","model":{"mae":…,"wape":…,"bias":…},
           "baseline_last_week":{"mae":…,"wape":…,"bias":…},"band_coverage":…,"busiest_hours":[…]}
```

Layout, top to bottom:
- A heading "Tomorrow, hour by hour" with the `source` label and a two-button switch: **Normal day** / **Mall event**.
- A day picker (7 small buttons with weekday and date).
- A bar chart of forecast orders per hour for the chosen day and scenario: one bar per hour 06–20, a thin vertical line on each bar from `low` to `high`, hour labels under the bars, value above each bar, a horizontal dashed line at 35 orders labelled "rush level". Bars at or above 35 use the accent colour, the others a grey. Under the chart one sentence: "Busiest: 08:00–10:00, about 120 orders" (computed).
- A roster table for 2026-12-09 (shown for that date only; other dates show "Roster is planned one day ahead"): hour, orders expected, crew needed, crew planned, change. The change column says "+1 part-timer" (accent) or "1 more than needed" (muted) or "—".
- A plain summary computed from the rows: total part-timer hours to add, total over-rostered hours, and when **Mall event** is on, what changed against the normal day ("+212 orders between 11:00 and 16:00, 3 more part-timer hours").
- One line on forecast quality from `report`: "Checked on the last 28 days it never saw: off by 18% of orders, against 24% for the same-hour-last-week rule. 81% of hours landed inside the low–high band." Numbers come from the report; WAPE shown as a whole percent.
- A button **Approve roster**. Pressing it calls `onApprove({ scenario, rows })`, then the button becomes the text "Approved by the manager at 14:02" (browser time). Switching scenario makes it a button again.

Pure functions to export and test: `LancarPlan.rowsFor(forecast, date, scenario)`, `LancarPlan.busiest(rows)` → `{from, to, orders}` (best 2-hour window), `LancarPlan.rosterSummary(rosterRows)` → `{part_timer_hours, over_rostered_hours}`, `LancarPlan.diff(baseRows, eventRows)` → `{extra_orders, from, to}`.

## 2. Door screen (`door.js`, `door.html`)

What a customer sees at the entrance, so the next customer is guided before joining the queue. `LancarDoor.mount(root, { bus })`. Large type, readable from 3 metres.

- Pure function `LancarDoor.advise(msg)` → `{ headline, lines: [..], tone: "ok" | "busy" | "full" }`:
  - order wait in minutes = `ceil(queue.people * 1.0)`; drink wait in minutes = `max(1, pickup.drinks_waiting)` (two baristas, about 2 minutes a drink, so one drink a minute).
  - tables free = `seat_a.tables_free + seat_b.tables_free`.
  - `ok`: tables free ≥ 3 → headline "Tables free", line "Seating B has 4 clean tables" for the zone with more free tables (name the zone with more).
  - `busy`: tables free 1–2 → headline "2 tables left", line naming the zone.
  - `full`: tables free 0 → headline "No table right now", line "Takeaway is ready in about 6 minutes" (order wait + drink wait), and if `waiting_seat > 0` a line "3 people are waiting for a table".
  - Always a line "Order in about 4 minutes, drink about 3 minutes after".
- `mount` shows headline, lines, a small "updated 12:31" and the label `simulated`.
- `door.html` loads only `js/door.js`, `css/app.css`, `css/panels.css`, listens on `new BroadcastChannel("lancar-feed")` for `{type:"zone-state", msg}` and renders the same thing full window on a dark-on-light layout. With no message after 3 seconds it says "Open the demo page in another tab of this browser".

## 3. Space-use heatmap (`heat.js`)

`LancarHeat.mount(root, { bus })`. A grid: one row per zone (Queue, Pickup, Seating A, Seating B), one column per 5 simulated minutes, the last 24 columns (2 hours), newest on the right, time labels every 6 columns.

- Pure `LancarHeat.create()` → `{ add(msg), buckets() }`. `add` keeps, per 5-minute bucket and zone, the average use: queue = people / 8, pickup = people / 10, seating = (tables − tables_free − dirty_tables) / tables in use by customers, plus the average `dirty_tables / tables` separately. Values clamp to 0–1 (queue may exceed 1; keep the raw value too as `over`).
- Cell colour: white at 0 to the accent colour at 1 (five steps). A cell with average dirty share ≥ 0.4 gets a small dark corner mark. A queue cell over 1 gets a red outline.
- Legend under the grid: "share of the zone in use, 5-minute average" and the corner mark's meaning.
- One sentence per seating zone, computed: "Seating B was 14% used in the last hour." and, when a zone was under 20% for the last hour while the other was under 70%: "It could be closed and its air-conditioning set to eco." (this is advice text only).

## 4. Visitor journey (`journey.js`)

`LancarJourney.mount(root, { bus })`. Shows the flow of visitors from zone counts only. A line of text states it plainly: "Built from zone counts. Nobody is identified or followed."

- Pure `LancarJourney.create()` → `{ add(msg), snapshot() }`. From the `in_total` counts over a rolling 15 simulated minutes it gives, per stage (Queue, Pickup, Seating): people now, entries in the last 15 minutes, and average minutes spent = average people in the window ÷ entries per minute (Little's law; show "—" when entries are 0). Seating is A + B together, with the split kept.
- Also: share of drink buyers who sat down = seating entries ÷ pickup entries (15 min), and `standing_now` = `waiting_seat`.
- Drawing: three boxes left to right joined by arrows whose thickness follows entries in the last 15 minutes (SVG). Each box: stage name, people now (large), "avg 4.2 min", "38 came in, last 15 min". Under Seating: "A 6 · B 2". A fourth, smaller box "Standing with no table" appears between Pickup and Seating when `standing_now > 0`, in the spill colour.

## `check-panels.js`

Node only, no DOM. Feeds hand-made data into the pure functions above and checks the numbers: `busiest`, `rosterSummary`, `diff`; `advise` for the three tones (exact headlines); heatmap bucketing over 12 minutes of messages (2 full buckets) including a queue over capacity; journey averages on a steady stream (for example 2 people always in the queue and 1 entry a minute gives 2.0 minutes). Prints `ALL CHECKS PASSED` and exits 0.

## Acceptance checks

1. `node web/tests/check-panels.js` prints `ALL CHECKS PASSED`.
2. Loading each of the four scripts in node with no `window` and no `document` does not throw.
3. No file outside the list is created or changed.
