# Lancar Energy Optimisation V1 — decision rules, assumptions and limits

Status: deterministic rule engine and simulated estimates. **Not a trained machine-learning model.** No physical HVAC equipment is connected or controlled.

## In the demo page

- Shutdown stays the rule for a real shop: after 30 empty minutes the engine proposes it and a person approves it.
- The demo page shows only the gentler step: a closed zone goes from 24 °C to 26 °C eco and its lights dim. Nothing is switched off in the demo.
- Setting `rules.demoNeverOff: true` in `src/energy/config.js` makes this engine do the same: a zone that would be proposed for shutdown stays on eco at 26 °C. It is off by default.
- With `rules.demoNeverOff: true` the 10 to 29 minute eco reason also drops the words "rather than a full shutdown", since the demo never shuts a unit down.
- The demo page currently runs the simple version of this rule in `web/standin/energy.js`. This engine takes one zone-state message with `empty_duration_minutes` and a per-zone forecast, so it is not wired into the default page. Opening the page with `?energy=engine` runs this engine instead, through the adapter in `web/standin/energy-engine-mode.js`.
- The tariff and the grid factor in `src/energy/config.js` are illustrative defaults, as that file says, not measured values.

## Contract interfaces

- `plan(zoneStates, forecast, options)` → `[{ zone, action, setpoint_c, reason }]`, one entry per zone in input order. `action` is always one of `close`, `eco`, `reopen`. `options` is optional (`{ config, overrides }`).
- `kwh(log)` → exactly `{ baseline, lancar }`. `log` is an array of `zone-state.json`-shaped snapshots.
- `window.LancarEnergy = { plan, kwh }` is exposed by `energy/energy.js` as plain browser JavaScript; no build step or module imports are required.
- `calculateSavings()` in `src/energy/savings.js` is unchanged and remains separate from `kwh()`.

## Decision priority (highest first)

1. **Data quality / environmental safety** — elevated CO₂ or temperature outside the comfort ceiling blocks energy reduction.
2. **Occupancy** — any occupant detected keeps the zone in normal operation.
3. **Valid near-term rush** — only for an empty zone, and only with real forecast data.
4. **Continuous vacancy** — eco or shutdown candidate.
5. **Current AC state and manager decision** — final gate on the simulated effective action.

A missing forecast is reported as **unknown demand**, never as "no rush". Occupancy and sensor rules still run.

## Thresholds (all in `src/energy/config.js`)

| Rule | Condition | Result |
|---|---|---|
| Elevated CO₂ | `co2_ppm >= 1000` | `ventilation_required`; blocks shutdown/eco |
| Comfort ceiling | `temp_c > 26 °C` and AC not off | `normal`; blocks reduction |
| Rush preparation | high demand within 30 min | `prepare_zone`, suggested setpoint 23 °C |
| Occupied | `people > 0` | `normal`, setpoint from sensor or 24 °C |
| Eco vacancy | `10 <= empty < 30` min | `eco`, suggested setpoint 26 °C |
| Shutdown candidate | `empty >= 30` min | `shutdown`, approval required, no setpoint |
| Short/unknown vacancy | `empty < 10` min or not supplied | `normal`; vacancy is never assumed to be zero |
| No sensor, occupied | occupants known, sensor missing | `normal`, no sensor values invented |
| No sensor, empty | sensor missing | `hold_no_data`, no control change |
| Partial sensor | sensor object exists but CO₂ (`co2_ppm`) or temperature (`temp_c`) missing | safe `reopen`; reason lists the unavailable reading(s); eco/close withheld |

Boundaries are exact: 10 minutes enters eco; 30 minutes enters shutdown consideration. Vacancy must be supplied as `empty_duration_minutes` (also accepted under `zone.energy`).

The table names internal V1 rule outcomes. `plan()` maps them to the contract vocabulary at the boundary:

| Internal outcome | Contract `action` | `setpoint_c` |
|---|---|---|
| `shutdown`, AC already off, dismissed shutdown with AC off | `close` | sensor setpoint or 24 °C |
| `eco` | `eco` | 26 °C |
| `normal`, `prepare_zone`, `ventilation_required`, `hold_no_data`, dismissed with AC on | `reopen` | sensor setpoint or 24 °C |

`reopen` means "keep the zone operating"; it is also the safe fallback for ventilation flags, partial sensors and missing data, so none is ever reduced to eco or close. `setpoint_c` is always numeric in `plan()` output, matching the contract examples. For a `close` entry the reason states explicitly that the zone's AC is switched off and that the numeric setpoint is retained only for contract compatibility — it is not a temperature to set.

**Partial sensor safety:** a sensor object with a missing CO₂ or temperature value is not treated as a full reading. The engine produces the safe `reopen` action, names the unavailable field(s) in the reason, and never issues eco or close. If a valid but elevated CO₂ value is present alongside a missing temperature, the ventilation requirement is preserved in the reason and constraints. Humidity (`rh`) is not currently a gating reading.

## Forecast interface

`forecast` is optional and deliberately loose so a future forecast service can be attached without rewriting rules. Accepted forms:

- array of `{ zone, minutes_until_rush, predicted_demand }`
- zone-keyed object, e.g. `{ seat_b: { minutes_until_rush: 20, predicted_demand: 'high' } }`
- object wrapping either of the above under `forecast` or `zones` — both `{ forecast: { seat_b: {...} } }` and `{ zones: { seat_b: {...} } }` are supported, as are wrapped arrays
- aliases: `minutes_to_rush`, `rush_in_min`, `eta_minutes`, `t_until_rush`, `minutes`; `demand`, `level`, `demand_level`; boolean `rush` maps to high/low

Demand accepts `high`/`medium`/`low` strings or a 0–1 fraction (0–100 percentages are normalised). Missing demand remains `unknown`.

## Manager override

Overrides are simulated only. Pass `{ overrides: { seat_b: { status: 'approved' | 'dismissed' | 'normal' } } }` as the third argument to `plan()`, or put `overrides` / `manager_overrides` on the zone-state object. `plan()` reports the resulting effective action. Dismissal retains normal operation and must not clear an active environmental flag.

## Actual kWh integration (`kwh(log)`)

- Timestamp parsed with `Date.parse`; snapshots with invalid timestamps or no usable readings are skipped.
- Duplicate records for the same zone are merged field by field: the first valid `kw_baseline` and the first valid `kw` are kept. A later record can supply a field that was missing, but never overwrites or adds to a field already captured — so no valid reading is discarded and no zone is counted twice.
- `kw_baseline` feeds `baseline`; `kw` feeds `lancar`. Missing or negative/non-finite readings do not contribute.
- Consecutive usable snapshots with increasing timestamps are integrated with the trapezoidal rule: `energy = (kW_prev + kW_next) / 2 × elapsed_hours`.
- Out-of-order or duplicate timestamps are skipped. Fewer than two usable snapshots returns `{ baseline: 0, lancar: 0 }`.
- No power factors, tariffs or simulated assumptions are used for these two numbers.

Trapezoidal integration is a documented choice; the pasted contract examples did not include a power-log fixture, so no example output could be compared.

## Estimated savings (`calculateSavings()`, preserved)

`energy = power_reduction × duration_hours`, `cost = energy × tariff`, `CO₂ = energy × grid_factor`. Power reduction uses configurable action power factors and a reference power of `max(kw, kw_baseline)`. Tariff (0.28 RM/kWh), grid factor (0.55 kg CO₂/kWh) and duration (1 h) are **illustrative defaults**, editable in the UI. A ledger keyed by outlet, zone, action, power and assumptions prevents repeated snapshots from stacking up. Results are labelled estimated and simulated, never realised.

## Assumptions and limitations

- Zones are matched to sensors by `zones[].id` ↔ `sensors[].zone`, never by array order.
- `zone-state.json`, `ack.json`, `alert.json` and `roster.example.json` are outside the energy contract; only zone and sensor fields are consumed here.
- The pasted `forecast.example.json` was identical to `energy-plan.example.json` (actions, not predicted demand). It is treated only as a plan-output example, not as forecast input.
- `plan()` emits only `close`/`eco`/`reopen` with the contract field names. The capacity-based "everyone fits in Seating A" rule behind the example `close` entry is not implemented: no capacity signal for that decision exists in the supplied contract inputs.
- Sensor freshness, event-time alignment, shared-AC equipment scope, anti-short-cycling, humidity limits, ventilation rate, minimum on/off times and recommendation expiry are **not implemented** — no values were supplied for them.
- A zone-level meter is not validated as a shop-wide meter; power readings affect estimates, not the safety-critical occupancy decision.
- Internal recommendation objects may carry a `null` setpoint, but `plan()` always returns a numeric `setpoint_c` as the contract examples do.
- All recommendations require manager review. Approval changes only the simulated plan.
