# Lancar: Team 02 build plan (AI NXT 2026, Challenge 01)

Plan written Tue 8 Dec 2026, 20:30 MYT. All times are MYT (UTC+8).

**Changed on Wed 9 Dec, after this plan was written.** Two design choices below are out of date; the [README](README.md) has the current ones. (1) 5G: each camera has its own SIM and sends video over 5G to AI at the operator's edge, which returns counts. There is no gateway in the shop, and there are five cameras: one for each zone and one outside the door. (2) Energy: a closed zone's air-conditioning goes to 26 °C and its lights dim. Nothing is switched off.

**Working hours:** Shaqilah, Lyn and Caleb work **09:00–21:00**. Muaz also works overnight Tue→Wed and builds the whole demo with *stand-in* forecast and energy parts. On Wednesday each owner replaces their stand-in with the real thing.

| Person | Role in this build |
|---|---|
| Muaz | Builder. Simulator, dashboard, alert loop, integration, repo, submission |
| Shaqilah | Data scientist. Demand forecast, roster, before/after metrics |
| Lyn | CS/cyber. Energy pillar (engine + panel), 5G/IoT architecture, privacy note, link tests |
| Caleb | Finance. Benefit and sustainability numbers (sourced), deck, pitch script, AI-tool evidence |

Everyone builds their own part in **WorkBuddy** (CodeBuddy for code is fine too; the credits are shared).
**Screenshot every prompt and result**, because the AI Tool Usage Proof is a required submission item. Save the screenshots to `evidence/<your-name>/`.

---

## 1. The final idea (one line)

> **Lancar reads how a coffee shop is being used, zone by zone, and turns it into three actions: move the right crew member, guide the next customer, and cool only the zones that are in use.**

The problem comes from Lyn's doc and the pitch page. A coffee shop's demand swings hour by hour, and today it reacts too late on three fronts:

- **Staff:** at lunch everyone is on the bar, so dirty tables pile up and new customers walk out because they see no free seat. On quiet days too many staff are rostered.
- **Space:** the queue spills into the walkway while a seating section sits empty, and nobody knows until it's already bad.
- **Energy:** every AC runs at 24°C from opening to closing, even in sections that are empty for hours.

The four pillars all share **one input**, the zone occupancy feed:

| Pillar | What the AI does | What the user does with it |
|---|---|---|
| 1. Demand forecast | Predicts orders per hour for tomorrow (model trained on sales or footfall data Shaqilah chooses) | The manager sees the busy hours before they happen |
| 2. Workforce allocation | Turns the forecast into a roster within the staff cap. Live, it picks who can be spared when a zone needs help | The manager approves the roster. A crew member gets a phone/watch alert and taps **On it** |
| 3. Visitor flow and space | Reads zone states and predicts *time-to-spill* (minutes until the queue reaches the walkway or seats run out). It also draws a heatmap and a journey view | Crew act before the spill. A door screen shows "seats free / drinks ready in ~N min" |
| 4. Smart energy | Closes a quiet zone (seats everyone in the other one), then sets that zone's AC and lights to eco, then off; reopens and pre-cools it before a predicted rush. It also tracks kWh. The demo shop is a shoplot with its own AC per zone; mall shops with central AC are covered in the pitch | The manager sees kWh, RM and CO₂ saved today, plus a weekly energy report |

**5G story.** This leg is simulated and labelled as such in the deck. A 5G IoT gateway (the device in U Mobile's own deck) sits in the shop and carries camera counts, mmWave occupancy, temperature/air sensors and the smart energy meter to Lancar on its own network lane, separate from the shop's or mall's Wi-Fi. Setup is a SIM, there is no IT cabling, and crew phones work anywhere on the floor. In the demo, the gateway and the camera are simulated in the browser. The alert that reaches the iPhone/Apple Watch is real.

**Honesty rules for the pitch:**
- Every simulated thing carries a "simulated" label. The judging guide asks for this.
- We claim no staff cuts and no staff surveillance, and we never infer who customers are (no demographics).
- Every number in the deck comes from `results/` or from a sourced row in `benefit/assumptions.csv`.

---

## 2. The demo (what judges see in about 2 minutes of the 5-minute pitch)

```
LAPTOP / PROJECTOR  (one web page, hosted on GitHub Pages)
 ┌──────────────────────────────┬────────────────────────────────────┐
 │ SIMULATED CAMERA + SENSORS   │ LANCAR DASHBOARD                   │
 │ coffee-shop floor, zones:    │ zone cards + time-to-spill         │
 │ Queue · Pickup · Seating A/B │ AC per zone · kWh / RM / CO2 today │
 │ scenario buttons:            │ "Plan ahead" tab: forecast+roster  │
 │ [Lunch rush] [Mall event]    │ alerts log + response time         │
 │ [Tables dirty] [Zone empty]  │                                    │
 └──────────────┬───────────────┴───────────────▲────────────────────┘
                │ alert (HTTPS push via ntfy.sh)│ "On it" (ack)
                ▼                               │
        iPhone beside the screen (ntfy app) → Apple Watch buzzes
        "Clear 4 tables, Seating A. 2 groups waiting for seats"  [On it]
```

Demo script:
1. **Plan ahead.** Show tomorrow's forecast and the roster. Then click **Mall event** to show the plan change (one extra part-timer from 12:00 to 15:00, and Seating B reopened and pre-cooled at 11:30).
2. **Live.** Click **Lunch rush**. The queue grows, time-to-spill shows "6 min", the tables go dirty, and Lancar picks the crew member to move. The iPhone/Watch buzzes, we tap **On it**, the dashboard shows "acknowledged in 5 s", and the zone clears.
3. **Energy.** Click **Zone empty**. Lancar closes Seating B and seats new customers in A. Once B is empty, its AC goes to eco after 10 min and off after 30 min, and the kWh counter moves.
4. **Proof.** Show the before/after card, computed from the same lunch run 30 times with and without Lancar (median and range).

Why ntfy: it's free, needs no account and no server of our own, and it delivers a real push notification to the iPhone, mirrored to the Apple Watch. The page posts to `https://ntfy.sh/<alert-topic>`. The tap comes back on `<ack-topic>`, which the dashboard listens to.
**Go/no-go: Wed 03:00** (Muaz, overnight). If ntfy's action button doesn't work on iOS, the notification instead opens our `crew.html` page, which has an **On it** button. That is the same loop with one extra tap.

---

## 3. Data: final decision

| Data | Use | Source / licence | Label in deck |
|---|---|---|---|
| **Demand history: Shaqilah's choice.** Any sales or footfall data she is comfortable with, timestamped to at least the hour | Train and test the hourly demand forecast (hold out the latest period as the test set) | Shaqilah picks it and notes the source and licence in `forecast/README.md`. An optional starter set is already in `data/` (Maven Roasters coffee-shop sales, CC0) | "Public sample data; a pilot retrains on the outlet's own POS" |
| Scenario multipliers: festive, promo, mall event, rain | Shift the forecast for days the data never saw | Shaqilah's scenarios, stated as assumptions | "Assumed uplift, to be checked in a pilot" |
| Simulated camera + sensor feed (zone counts, dwell, dirty tables, temperature, AC state, kW) | Drive the live demo. Arrivals come from the forecast, so the two pillars connect | Generated by our simulator (`sim/`) in the same JSON a real people-counting camera or meter would send | "Simulated sensors" |
| Energy and money constants (TNB tariff, AC power per unit, grid emission factor, crew wage/hour) | kWh, RM and CO₂ figures | Caleb finds an official source for each and logs it in `benefit/assumptions.csv` | Source in the footnote |

**What the rest of the build needs from the forecast (the only fixed part):** `forecast/forecast.json` in the `contract/forecast.example.json` format: one demo day, one row per opening hour, expected customers per hour (the `orders` field) with a low/high band, for each scenario (base, festive, promo, mall event, rain). Plus `roster.json` and one accuracy number on held-out data. Which dataset and which model are Shaqilah's call.

**Known limits, and how we say them:**
- We say where the forecast data comes from. If it isn't from a Malaysian mall outlet, the curve will differ, which is exactly why the model retrains per outlet.
- If the data has no festive season, festive effects are assumptions, not learned.

---

## 4. The shared data contract (**FROZEN Tue 8 Dec 22:30**; changes only if the team agrees)

`contract/zone-state.json` is sent every 2 simulated seconds:
```json
{"t":"2026-12-09T12:31:05+08:00","outlet":"demo-1","source":"simulated",
 "zones":[{"id":"queue","people":7,"in_total":96,"dwell_s":240},
          {"id":"pickup","people":5,"in_total":88,"drinks_waiting":4,"waiting_seat":1},
          {"id":"seat_a","people":3,"in_total":25,"seats":12,"tables_free":0,"dirty_tables":3,"open":true},
          {"id":"seat_b","people":0,"in_total":14,"seats":10,"tables_free":5,"dirty_tables":0,"open":true}],
 "sensors":[{"zone":"seat_b","temp_c":23.1,"rh":58,"co2_ppm":640,"ac":"on","setpoint_c":24,"kw":1.6,"kw_baseline":1.6}]}
```
`contract/alert.json` is what Lancar sends; `ack.json` is what the crew member sends back:
```json
{"id":"a-0123","type":"clear_tables","zone":"seat_a","to":"Dina","why":"3 dirty tables, 2 groups waiting","t":"..."}
{"id":"a-0123","by":"Dina","status":"on_it","t":"..."}
```
`forecast/forecast.json`: `[{"date":"…","hour":12,"orders":118,"low":96,"high":140,"scenario":"base"}]`
`forecast/roster.json`: `[{"hour":12,"crew_needed":5,"crew_planned":5,"part_timers":1}]`
`energy/` exports `plan(zoneStates, forecast) → [{"zone":"seat_b","action":"close|reopen|eco|off|precool|on","setpoint_c":26,"reason":"…"}]` and `kwh(log) → {"baseline":…,"lancar":…}` (kWh).

**Frozen details:**
- Zone fields: `people` is persons in the zone right now (in the simulator every customer comes alone and takes one table, so a seating zone never holds more people than tables). `in_total` is how many people have walked into the zone since opening, as a people counter's line-crossing count gives. `dwell_s` is the average time the people now in the queue have waited. `drinks_waiting` is drinks ordered and not yet collected (queued, being made or on the shelf). `waiting_seat` is people holding a drink and standing because no clean table is free. `tables_free` is clean, empty tables (0 while the zone is closed). `dirty_tables` is empty tables not yet cleared. `open` is false while a seating zone is closed to new customers (the energy plan closes a quiet zone).
- `sensors` has one entry per zone (the example shows one).
- `kwh(log)`: `log` is the list of zone-state messages for the period. It adds up each sensor's `kw` over time for `lancar`, and each sensor's `kw_baseline` for `baseline`. `kw_baseline` is what that AC unit would draw if it stayed on at 24°C; the simulator fills it in.
- `energy.js` is a plain `<script>` file, with no `import`/`export` and no build step. It ends with `window.LancarEnergy = { plan, kwh };`.
- ntfy topic names are never written in this repo (it is public). The page makes a random topic per visitor and shows it as a QR code.

---

## 5. Repo

`github.com/mmuazhr/lancar`. It's **public** so GitHub Pages hosts the demo for free with no sign-in. The repo holds no briefing deck, no emails, no keys and no credit codes.

```
lancar/
  README.md            what it is, live link, how to run
  PLAN.md              this file
  contract/            the JSON examples above
  web/                 index.html (sim + dashboard), crew.html, js/ …   ← Muaz
  forecast/            notebook, forecast.json, roster.json, accuracy.md ← Shaqilah
  energy/              energy.js, rules.md, panel                       ← Lyn
  results/             before-after.json (30 runs), how-measured.md     ← Shaqilah + Muaz
  benefit/             assumptions.csv (each row sourced), benefit.md   ← Caleb
  deck/                Lancar-Team02.pdf + source                       ← Caleb
  architecture/        5G-IoT diagram (PNG/SVG), privacy-security.md    ← Lyn
  evidence/<name>/     WorkBuddy/CodeBuddy screenshots                  ← everyone
```

**How to add your work without git skills:** fork https://github.com/mmuazhr/lancar (once) → in your fork, press **Sync fork**, open your folder → **Add file → Upload files** → commit → **Contribute → Open pull request**. Muaz merges it. Only touch your own folder; nothing reaches the live demo until it's merged.

---

## 6. Tasks, PICs and WorkBuddy prompts

Each card has: what it is, the output, the done-check, and a prompt to paste into WorkBuddy. Fill in the `<…>` parts.

### Muaz (builder)

**M0. Repo + contract** · Tue 20:00–21:00 · output: repo, folders, `contract/*.json`, README · done when: all 3 teammates can upload a file.

**M1. Simulated camera + sensors** · Tue 21:00–Wed 00:30 · output: `web/sim.js`.
- Port the floor sim from the current pitch page.
- Add 4 zones and AC units with temp/kW, plus the 4 scenario buttons.
- Use a fixed arrival list so runs are repeatable, and emit zone-state JSON every 2 s.
- Done when: clicking Lunch rush visibly changes the zone JSON within 2 s.
> WorkBuddy/CodeBuddy: "In `web/`, build a canvas coffee-shop floor simulator. Zones: queue, pickup, seat_a (12 seats), seat_b (10 seats). Customers arrive from an arrival list (array of minutes), queue, pick up, sit, and leave dirty tables. Each zone has an AC unit with temp_c, setpoint_c, kw. Every 2 sim-seconds emit an object matching `contract/zone-state.json` on a JS event bus. Add buttons Lunch rush, Mall event, Tables dirty, Zone empty that change the arrival rate or state. Label the panel 'Simulated camera + sensors'."

**M2. Dashboard + stand-ins** · Wed 00:30–01:30 (a hand-made forecast curve and simple AC rules so the demo works before the real parts arrive) · output: `web/index.html` dashboard half.
- Zone cards with time-to-spill, the alert log with response time, and slots for Lyn's AC panel and Shaqilah's Plan-ahead tab.
- Done when: every zone value on screen matches the JSON.

**M3. Alert loop** · Wed 01:30–03:00.
- Lancar's rule picks who to move, then sends to ntfy and the iPhone/Watch. The **On it** ack comes back and the dashboard logs it.
- Fallback is `crew.html`. **Go/no-go at 03:00.**
- Done when: phone buzzes within 5 s, tap is logged on the dashboard, and the zone clears in the sim.
> "Add `sendAlert(alert)` that POSTs to https://ntfy.sh/<alert-topic> with headers Title, Priority high, Click=<crew page URL>?id=…, Actions='http, On it, https://ntfy.sh/<ack-topic>, body=<id>'. Add an EventSource on https://ntfy.sh/<ack-topic>/sse that marks the alert acknowledged, records seconds taken, and tells the sim the crew member is moving."

**M4. Door screen, heatmap, journey view** · Wed 03:30–06:00 · output: Plan-ahead tab, and the sim's arrivals driven by `forecast.json`.

**M5. Integrate the real forecast + energy, then before/after runs** · Wed 12:30–16:00.
- Plug in Lyn's `energy.js`.
- Run 30 seeds, each lunch run once without Lancar and once with it, and save `results/before-after.json`.
- Done when: the numbers on the page equal the JSON.

**Rest** · Wed 06:00–08:00 (sleep at least 90 min). **Mentoring + mentor fixes** · Wed 09:00–12:30. **M7. Backup demo video (2 min, screen + phone)** · Wed 16:00–17:30. **M8. Submit** · Wed 21:30–22:00.

### Shaqilah (data scientist)

**S1. Pick data + prep** · Wed 09:00–10:30 · output: `forecast/hourly.csv` (date, hour, orders or visitors; outlet if there are several) plus one EDA chart. Use any dataset you're comfortable with and write its source and licence in `forecast/README.md`.
> WorkBuddy: "Load the attached sales/footfall data. Count customers per date per hour (per outlet if there are several). Save as hourly.csv. Plot average customers by hour for weekdays vs weekends. Summarise the peak hours in 3 bullets."

**S2. Forecast model** · Wed 10:30–12:30.
- Output: `forecast/forecast.json` for a demo day, plus `accuracy.md` with MAPE on the held-out period and a chart of actual vs predicted.
- Done when: test-month MAPE is written down, whatever the value.
> "Train a model to predict customers per hour from hour, day of week, outlet (if any), and the recent trend. Hold out the latest month (or last 20%) as the test set. Report MAPE and plot one test week, actual vs predicted. Export a forecast for one weekday with low/high bands as JSON in this format: <paste contract>."

**S3. Roster + scenarios** · Wed 13:30–15:30.
- Output: `roster.json`. Crew needed per hour = orders ÷ orders-per-crew-hour, within a daily cap (e.g. 6 crew, AM/PM shifts), with part-timers on peak.
- Scenario multipliers: festive, promo, mall event, rain. Each is written as an assumption.

**S4. Before/after method + validation** · Wed 15:30–17:30.
- Write `results/how-measured.md`: fixed arrival list, 30 seeds, the metrics (wait minutes, dirty-table minutes, walk-outs, kWh), and median and range.
- Check Muaz's JSON for sense.

### Lyn (CS / cybersecurity)

**L1. Energy rules + sensor spec** · Wed 09:00–10:00 · output: `energy/rules.md`.
- Main action, closing a quiet zone: everyone fits in Seating A and no rush forecast in the next 30 min → close Seating B. Once B is empty: ≥10 min → AC and lights eco 26°C; ≥30 min → off. Rush forecast in 30 min or A nearly full → reopen B and pre-cool 24°C. CO₂ > 1000 ppm → ventilation. Thresholds are Lyn's call. Add a short note for mall shops with central AC (own fan-coil unit, or advice only).
- Baseline for comparison: all ACs at 24°C from opening to closing.
> WorkBuddy: "Write occupancy-based energy rules for a 4-zone shoplot coffee shop (queue, pickup, seat_a, seat_b) with its own AC per zone, using live zone occupancy and an hourly demand forecast. The main action is closing a quiet seating zone (seat everyone in the other one), then setting its AC and lights to eco, then off, and reopening and pre-cooling it before a forecast rush. Include close, reopen, eco, off, pre-cool and ventilation rules, a comfort guard (never above 26°C while occupied), and a baseline of all units at 24°C 7am–9pm. Output as a numbered rule list plus pseudo-code."

**L2. Energy engine + panel** · Wed 10:00–14:00 (replaces Muaz's stand-in).
- Output: `energy/energy.js` exporting `plan()` and `kwh()` per the contract, plus an AC panel (4 zone cards showing open or closed and the AC and lights state, a kWh/RM/CO₂ counter, and a daily energy report).
- Done when: in a quiet period the sim closes Seating B, its AC goes to eco, then off, and the counter moves.
> CodeBuddy/WorkBuddy: "Implement energy.js: plan(zoneStates, forecast) returns per-zone actions per <rules.md>; kwh(log) integrates kw over time for baseline vs Lancar. Build a small HTML panel showing each zone's temp, setpoint, AC state and reason, plus today's kWh saved. Plain JS, no build step."

**L3. 5G/IoT architecture + privacy note** · Wed 14:00–16:30.
- Output: diagram (sensors → 5G IoT gateway → Lancar cloud → dashboard / crew phones / AC controller), with the simulated parts labelled.
- `privacy-security.md` covers: counts only and no faces leave the device, no demographics, a separate 5G lane, crew phones get tasks and are not tracked.

**L4. Link + phone tests** · Wed 16:30–17:30, and again at 20:30.
- Open the live link logged out (incognito) on 3 phones and 1 laptop, and log any breakage.

### Caleb (finance)

**C1. Benefit numbers** · Wed 09:00–11:30 · output: `benefit/assumptions.csv`.
- Columns: name, value, unit, source URL, date checked.
- Rows: TNB commercial tariff (sen/kWh), split-AC kW, grid emission factor (kg CO₂/kWh), crew wage RM/hour, average ticket RM, walk-out rate.
- Done when: every row has an official or credible source.
> WorkBuddy: "Find current official values with source links for: Malaysia TNB commercial electricity tariff (sen/kWh) for small shops; typical power draw of a 2–2.5 hp split air-conditioner (kW); Malaysia grid emission factor (kg CO2/kWh, Energy Commission / SEDA); typical barista hourly wage in Klang Valley; average coffee order value at a mid-range chain. Put them in a table: name, value, unit, source URL, date."

**C2. Deck skeleton** · Wed 11:30–14:00.
- 8–10 slides in the organisers' order: Team & Challenge, Problem & Users, Solution & User Flow, Meaningful AI (with CodeBuddy/WorkBuddy usage), Purposeful 5G (simulation labelled), Working Demo, Benefit & Sustainability, Scale & Next Step.
> WorkBuddy: "Build a 9-slide pitch deck from the attached PLAN.md following this outline: <8 sections>. Headline + max 25 words per slide, one visual per slide, team name 'Team 02, Lancar', challenge 'Intelligent Visitor Flow and Space Utilisation'. Leave placeholders for demo screenshots and result numbers."

**C3. Evidence collector** · ongoing; checkpoints Wed 13:00 and 17:00 · output: `evidence/` with each member's best 3 screenshots, plus one slide "How WorkBuddy/CodeBuddy built Lancar".

**C4. Deck v1 + 5-min script** · Wed 14:00–17:30. Fill in the real numbers from `results/` and `benefit/`. Write the 5-min script plus 5 likely Q&A answers. **C5. Final PDF** · Wed 20:30.

### Everyone
- Tue 20:30–21:00 kickoff (fork the repo; check you can log in to WorkBuddy). Wed 09:00 stand-up (10 min). Wed 13:00 written check-in (one line each: done / next / blocked).
- Wed 09:00–13:00 mentoring (the deck says 09:00–11:00 and the KrackedDevs email says 11:00–13:00, so be free for both).
- **Wed 18:00 FREEZE + regroup call.** Wed 22:00 submit.

---

## 7. Milestones and rules

| When | Milestone | If it slips |
|---|---|---|
| Tue 21:00 | Kickoff done; everyone has forked the repo and can log in to WorkBuddy | Muaz follows up in DMs |
| Tue 22:00 | Data formats frozen (Muaz) | — |
| **Wed 03:00** | Whole loop works with stand-ins: sim → dashboard → iPhone/Watch → On it → dashboard (Muaz) | Switch to the `crew.html` fallback |
| **Wed 08:30** | Demo-ready for mentors (stand-ins clearly marked) | Demo what works, ask about the gaps |
| Wed 12:30 | Real forecast v1 in the repo (Shaqilah) | Keep the stand-in curve, labelled |
| Wed 14:00 | Real energy engine v1 in the repo (Lyn) | Keep the stand-in rules, labelled |
| Wed 17:30 | Backup video recorded; deck v1 complete | Phone screen recording |
| **Wed 18:00** | **FREEZE.** Regroup call: watch the demo, review the deck, decide who pitches | After this, only bug fixes and wording |
| Wed 20:30 | Final PDF; logged-out link test passed (before the team's 21:00 stop) | Fix the link first, polish second |
| **Wed 22:00** | **Submit** (Muaz): deck PDF + AI-tool evidence + demo link + backup video | Thu 07:00–11:00 is emergency only |
| Thu 10 Dec | 12:00 submission closes (already done). 13:00 Top 10 announced, 13:10 pitches (5 min + 3 min Q&A) | Rehearse twice on the way |

Rules:
1. Only touch your own folder.
2. Every number in the deck needs a file behind it.
3. Every simulated thing is labelled.
4. Screenshot your WorkBuddy work as you go.
5. Blocked for 30 min? Post it in Team 02.
