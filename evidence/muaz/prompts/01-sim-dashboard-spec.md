# Spec 01: simulated floor + Lancar dashboard (first draft)

Prompt spec given to WorkBuddy. Scope: files inside `web/` only.

## Ground rules

- Plain HTML, CSS and JavaScript. No build step, no framework, no CDN, no external fonts.
- Classic `<script>` files (no `import`/`export`). Each file attaches exactly one global: `window.LancarRng`, `window.LancarBus`, `window.LancarSim`, `window.LancarDash`.
- Must work when served with `python3 -m http.server 8000` from the repo root and opened at `http://localhost:8000/web/`, and on GitHub Pages under `/lancar/web/`. Use relative paths only.
- `sim.js` must also run with no DOM (it is used headless for repeated runs). Keep all drawing in a separate file.
- Do not touch anything outside `web/`. Do not run git commands.

## Files

```
web/index.html
web/css/app.css
web/js/rng.js        seeded random numbers (mulberry32)
web/js/bus.js        tiny publish/subscribe
web/js/sim.js        the simulation, no DOM
web/js/floor.js      draws the simulation on a <canvas>
web/js/dashboard.js  the Lancar dashboard, alert rule, on-screen crew phone
web/js/app.js        wires everything together, buttons, clock
```

## Simulation (`sim.js`)

**Clock.** Starts at 11:30 on 2026-12-09 (+08:00). Fixed step of 2 simulated seconds. At speed 1x, one real second is one simulated minute (30 steps per second). Speeds: pause, 1x, 4x.

**Randomness.** Everything random goes through `LancarRng.create(seed)`. Seed comes from `?seed=` in the URL, default `7`. Same seed and same button presses must give the same run.

**Arrival manifest.** At start, generate the full customer list for the day from an hourly rate curve (customers per hour, an array of `{hour, orders}`; a default stand-in curve is built in). Each customer is `{id, arrive_s, dine_in, stay_s, till_s, drink_s}`. `dine_in` is true for 50%. `stay_s` 8–20 min, `till_s` 45–75 s, `drink_s` 90–150 s. The manifest depends only on the seed and the curve, never on what crew do, so two runs with the same seed serve the same customers.

**Shop.**
- Queue: FIFO to one till. Room for 8 people inside the shop. Person 9 onward is "spilling into the walkway".
- Bar: two baristas, one drink each at a time. Finished drinks wait at pickup until collected.
- Seating A: 6 tables x 2 seats (12 seats). Seating B: 5 tables x 2 seats (10 seats).
- A dine-in customer with a drink takes a clean, free table in an open seating zone. If there is none, they stand and wait up to 8 minutes, then leave (count as "left without a seat").
- When a seated customer leaves, the table becomes dirty 90% of the time. A dirty table cannot be used until a crew member clears it (60 s per table).
- A seating zone can be open or closed. A closed zone takes no new customers; people already seated finish normally.

**Crew.** Aina (till), Chong and Dina (bar), Ben (on break until 12:20, then floater). `sim.dispatch(name, task, zoneId)` sends a crew member: 20 s walk, do the task (`clear_tables` clears every dirty table in that zone), 20 s back to their role. While away, their station works without them. With no dispatch, crew only clear tables when the queue is empty and no drinks are waiting.

**Air-conditioning and sensors.** One AC unit per zone (`queue`, `pickup`, `seat_a`, `seat_b`). Modes: `on` (setpoint 24), `eco` (setpoint 26), `off`. Power: seating zones 1.6 kW on, 0.9 kW eco, 0 off; queue and pickup 1.2 kW on, 0.7 kW eco, 0 off. `kw_baseline` is always the `on` power. Temperature drifts toward the setpoint when the unit runs and toward 29 °C when off, plus a small rise per person. `co2_ppm` is about 420 + 35 per person, smoothed. `rh` stays near 55–62.

**Outgoing message.** Every step, publish `zone-state` on the bus, in exactly the shape of `contract/zone-state.json`: `t` (ISO with +08:00), `outlet: "demo-1"`, `source: "simulated"`, `zones` (queue: `people`, `dwell_s`; pickup: `people`, `drinks_waiting`; seat_a and seat_b: `people`, `seats`, `dirty_tables`) and `sensors` (one entry per zone: `zone`, `temp_c`, `rh`, `co2_ppm`, `ac`, `setpoint_c`, `kw`, `kw_baseline`).

**API.**
```js
const sim = LancarSim.create({ seed, rateCurve, bus });   // bus optional
sim.step();                       // advance 2 simulated seconds
sim.state();                      // full internal state for drawing
sim.zoneState();                  // the contract message
sim.scenario(name);               // "lunch_rush" | "mall_event" | "tables_dirty" | "zone_empty"
sim.dispatch(name, task, zoneId);
sim.setZoneOpen(zoneId, open);
sim.setAc(zoneId, mode, setpoint);
sim.metrics();                    // { served, wait_min_avg, dirty_table_min, standing_min, walkouts, kwh, kwh_baseline }
LancarSim.runHeadless({ seed, minutes, scenario, onStep });  // runs with no DOM, returns metrics()
```

**Scenarios.**
- `lunch_rush`: arrival rate x2.5 for the next 25 simulated minutes.
- `mall_event`: arrival rate x1.8 for the next 90 minutes.
- `tables_dirty`: four clean, empty tables in Seating A become dirty now.
- `zone_empty`: everyone in Seating B finishes and leaves now; arrival rate x0.4 for 40 minutes.

Rate changes work by adding or removing customers from the not-yet-arrived part of the manifest, using the seeded generator.

## Floor drawing (`floor.js`)

Top-down view on a canvas: door, queue line, till, bar, pickup shelf, Seating A, Seating B. Zones outlined with a dashed line and labelled. Customers are dots coloured by what they are doing. Tables show clean, occupied or dirty. Crew are dots with their names. Each zone shows its AC mode. The panel is titled **Simulated camera + sensors** and carries a visible **SIMULATED** label. Under it: the four scenario buttons, the speed control and the simulated clock.

## Dashboard (`dashboard.js`)

- **Zone cards**, one per zone, fed only by `zone-state` messages. Each shows people, its key number (dwell, drinks waiting, dirty tables, seats free) and a status: ok, busy or spill.
- **Time-to-spill** on the queue card and on a combined seating card: minutes until the queue passes 8 people, or until free clean seats in open zones reach zero, from the trend over the last 5 simulated minutes. Show "—" when the number is not heading that way.
- **Alert rule.** When an open seating zone has 3 or more dirty tables and 2 or more people have been waiting for a seat for 60 simulated seconds, publish `alert` in the shape of `contract/alert.json`. `to` is Ben if he is not on break, otherwise Dina. One open alert per zone at a time.
- **Alert log**: id, type, zone, who, why, time sent, seconds until acknowledged.
- **On-screen crew phone**: shows the newest alert as a phone notification with an **On it** button. Pressing it publishes `ack` in the shape of `contract/ack.json`. On `ack`, call `sim.dispatch(...)` and fill in the response time in the log.
- **Stand-in slots**, each visibly labelled "stand-in": an energy panel (AC mode per zone, kWh so far for baseline and for Lancar), a Plan-ahead tab, a door screen.

## Look

Two panes side by side at 1100 px and wider, stacked below that. Light, calm and plain: system font, one accent colour, thin borders, no gradients, no glow, no emoji, no stock phrases. Numbers use tabular figures.

## Acceptance checks

1. `http://localhost:8000/web/` loads with no console errors and the floor animates.
2. Clicking **Lunch rush** changes the `zone-state` numbers within 2 real seconds.
3. Every value on a zone card equals the latest `zone-state` message.
4. Two page loads with the same `?seed=` and no clicks give identical `zone-state` sequences for the first 600 steps.
5. `LancarSim.runHeadless({seed: 7, minutes: 90, scenario: "lunch_rush"})` returns metrics without touching the DOM, and gives the same result twice.
6. After **Tables dirty** during a rush, an alert appears in the log and on the crew phone; pressing **On it** sends Ben or Dina, the tables clear, and the log shows the response time.
7. The word SIMULATED is visible on the left pane.
