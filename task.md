# Lancar: engineering task tracker

Built from [PLAN.md](PLAN.md) (commit `9639d95`). Scope is the plan's scope; anything the plan leaves unclear is under [Open questions](#open-questions), not guessed.
Times are MYT. Owners: **M** = Muaz, **S** = Shaqilah, **L** = Lyn, **C** = Caleb.

## Progress

| Total | Completed | Remaining |
|---|---|---|
| 62 | 21 | 41 |

**Current focus:** Work is on branch `feat/judge-ready` and has not been pushed yet. Next is the submission package and the teammates' forecast, energy and benefit files.
**Last updated:** Wed 9 Dec 03:30 MYT.

How to keep this current: tick the box when the "Verify" step has actually passed, update the three counts above, and move **Current focus** to the next unticked task on the critical path.

**Repo state when this tracker was written:** `web/index.html` is a placeholder page. `index.html` redirects to `web/`. `contract/*.json` holds the six example payloads. `forecast/`, `energy/`, `results/`, `benefit/`, `deck/`, `architecture/` and `evidence/<name>/` hold only READMEs or `.gitkeep`. `benefit/assumptions.csv` has a header row only. No forks and no pull requests yet. GitHub Pages serves https://mmuazhr.github.io/lancar/web/ (HTTP 200).

**Local check used throughout:** from the repo root run `python3 -m http.server 8000` and open http://localhost:8000/web/ with the browser console open.

---

## Milestone 0: Kickoff and frozen contract (Tue 21:00 / 22:00)

- [x] **T0.1 Repo scaffold (M0, M).** Create the public repo with folders, `contract/*.json`, README and GitHub Pages.
  - Done when: the files in PLAN §5 exist and Pages serves `web/`.
  - Verify: `git ls-files`; `curl -s -o /dev/null -w "%{http_code}" https://mmuazhr.github.io/lancar/web/` → `200` (checked Tue 21:03).
- [ ] **T0.2 Every teammate can add a file (M0 done-check; M with S, L, C).** Each teammate forks, uploads one file into their own folder, and opens a pull request. Muaz merges it.
  - Done when: one merged PR from each of S, L and C.
  - Verify: `gh pr list --state merged` shows three PRs, one per teammate.
  - Depends on: T0.3.
- [ ] **T0.3 Kickoff (all, Tue 20:30–21:00).** Everyone forks the repo and confirms they can log in to WorkBuddy.
  - Done when: all four confirm in the Team 02 chat.
  - Verify: manual; `gh api repos/mmuazhr/lancar/forks --jq length` → `3`.
- [ ] **T0.4 Freeze the data contract (M, by Tue 22:00).** Settle the contract questions (OQ-1, OQ-2, OQ-3), then update `contract/*.json` and PLAN §4 to match. Include the new energy actions `close` and `reopen` (closing a quiet zone) in `contract/energy-plan.example.json`.
  - Done when: the contract files no longer change without the team agreeing, and teammates have been told it is frozen.
  - Verify: `for f in contract/*.json; do python3 -m json.tool "$f" >/dev/null || echo "BAD $f"; done` prints nothing; the freeze message is posted in Team 02.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the team check is still open.

---

## Milestone 1: Whole loop works with stand-ins (Wed 03:00, Muaz)

Critical path. M1 → M2 → M3 run in this order.

### M1 Simulated camera + sensors (Tue 21:00–Wed 00:30) → `web/sim.js`

- [x] **T1.1 Bring in the floor sim.** Port the floor simulator from the current pitch page into `web/sim.js`. The source is the team's earlier pitch page; it is **not** in the repo yet. Load it from `web/index.html`.
  - Done when: the canvas renders on the page.
  - Verify: local check; the console shows no errors.
  - Note (Wed 9 Dec): the simulator is now `web/js/sim.js`, with the drawing in `web/js/floor.js`.
- [x] **T1.2 Zones and customer flow.** Zones are `queue`, `pickup`, `seat_a` (12 seats) and `seat_b` (10 seats). Customers arrive, queue, pick up, sit, and leave dirty tables.
  - Done when: a customer visibly passes through every zone and leaves a dirty table behind.
  - Verify: local check, by watching one run.
- [x] **T1.3 AC units per zone.** The demo shop is a shoplot with its own AC unit per zone (see Decisions log). Each zone gets an AC with `temp_c`, `setpoint_c` and `kw`, plus the `rh` and `co2_ppm` fields the contract's `sensors[]` entries carry.
  - Done when: every zone has a `sensors[]` entry with all contract fields.
  - Verify: in the console, compare the emitted keys to `contract/zone-state.json`.
- [x] **T1.4 Repeatable runs.** Drive arrivals from a fixed arrival list (an array of minutes) and seed all randomness.
  - Done when: the same seed gives the same zone-state sequence.
  - Verify: run twice with the same seed, log both sequences, and diff them; they are identical.
  - Depends on: OQ-6, OQ-7.
- [x] **T1.5 Emit zone-state.** Every 2 simulated seconds, publish an object matching `contract/zone-state.json` on a JS event bus.
  - Done when: the bus delivers a contract-shaped object every 2 sim-seconds.
  - Verify: in the console, subscribe to the bus and log 5 messages; check the shape and the `source: "simulated"` field.
  - Depends on: T0.4.
- [x] **T1.6 Scenario buttons.** Add **Lunch rush**, **Mall event**, **Tables dirty** and **Zone empty**; each changes the arrival rate or the state.
  - Done when (PLAN): clicking Lunch rush visibly changes the zone JSON within 2 s.
  - Verify: click each button and watch the logged JSON change.
  - Note (Wed 9 Dec): the buttons are Sudden rush, Mall event, Dirty tables and Empty zone, under "Make it busy".
- [x] **T1.7 Label it.** The panel title reads "Simulated camera + sensors".
  - Done when: the label is visible on the page.
  - Verify: visual check.
  - Note (Wed 9 Dec): the panel is now titled "The shop" with a SIMULATED tag; the line under it says a camera and sensors would see this.

### M2 Dashboard + stand-ins (Wed 00:30–01:30) → dashboard half of `web/index.html`

- [x] **T1.8 Two-pane layout.** The sim is on the left and the Lancar dashboard on the right, as in the PLAN §2 diagram.
  - Done when: both panes render side by side on a laptop screen.
  - Verify: local check.
  - Note (Wed 9 Dec): it is three columns now: the shop, Lancar, and a crew phone.
- [x] **T1.9 Zone cards.** Add one card per zone, bound to the zone-state stream.
  - Done when (PLAN): every zone value on screen matches the JSON.
  - Verify: pause the sim and compare each card to the last logged JSON.
  - Depends on: T1.5.
  - Note (Wed 9 Dec): the zone cards are now rows on one board on the Now tab.
- [x] **T1.10 Time-to-spill.** Each card shows minutes until the queue reaches the walkway or seats run out.
  - Done when: the number falls during Lunch rush and is blank or "—" when there's no risk.
  - Verify: trigger Lunch rush and watch it count down.
  - Depends on: OQ-5.
  - Note (Wed 9 Dec): shown on the board as "5-minute trend: at the walkway in about N min"; blank when there is no risk.
- [x] **T1.11 Stand-in forecast.** Make a hand-made hourly curve in the `contract/forecast.example.json` format, clearly labelled "stand-in". File: under `web/` (exact path not fixed by the plan).
  - Done when: the dashboard can read it as if it were `forecast/forecast.json`.
  - Verify: `python3 -m json.tool` passes on it; the label shows on screen.
  - Note (Wed 9 Dec): the file is `web/data/forecast.json`; it is labelled stand-in on the Plan ahead tab.
- [x] **T1.12 Stand-in AC rules.** Write simple rules that output the `contract/energy-plan.example.json` format, labelled "stand-in".
  - Done when: in a quiet period Seating B gets a `close` action (new customers are seated in A), then `eco`, then `off` once it is empty.
  - Verify: click Zone empty and watch Seating B close, then its AC go to eco, then off.
  - Note (Wed 9 Dec): the rules are in `web/standin/energy.js`; the Empty zone button triggers them and the Energy tab is labelled STAND-IN RULES.
- [x] **T1.13 Slots for teammates' parts.** Add placeholder areas for Lyn's AC panel and the Plan-ahead tab.
  - Done when: both placeholders render with their labels.
  - Verify: visual check.
  - Depends on: OQ-13.
  - Note (Wed 9 Dec): both are built as working tabs (Energy and Plan ahead), each labelled stand-in, instead of empty placeholders.
- [ ] **T1.14 Alert log.** Show a list of alerts with the response time once acknowledged.
  - Done when: each alert row shows its id, zone, who, and seconds to ack (empty until acked).
  - Verify: fire a test alert by hand and check the row appears.
  - Note (Wed 9 Dec): built as "What Lancar did"; each row shows time, type, zone, who and seconds to answer, but not the alert id, so this stays open.

### M3 Alert loop (Wed 01:30–03:00)

- [ ] **T1.15 ntfy topics + phone.** Pick the alert and ack topic names, install the ntfy app on the iPhone, subscribe to the alert topic, and check the Apple Watch mirrors it.
  - Done when: a test push buzzes the phone and the watch.
  - Verify: `curl -d "test" https://ntfy.sh/<alert-topic>` → phone and watch both buzz.
  - Depends on: OQ-3.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the phone check is still open.
- [x] **T1.16 Who-to-move rule.** Lancar picks the crew member to move and builds an alert matching `contract/alert.json`.
  - Done when: Lunch rush produces an alert with `type`, `zone`, `to` and `why` filled in.
  - Verify: the alert is logged in the console and appears in the alert log (T1.14).
  - Depends on: OQ-4.
  - Note (Wed 9 Dec): the alert is "Clear tables" to a named crew member with a reason; it shows in the "What Lancar did" log.
- [ ] **T1.17 `sendAlert(alert)`.** POST to `https://ntfy.sh/<alert-topic>` with headers Title, Priority high, Click=`<crew page URL>?id=…` and Actions=`http, On it, https://ntfy.sh/<ack-topic>, body=<id>`.
  - Done when (PLAN): the phone buzzes within 5 s.
  - Verify: fire an alert with the phone beside you and time it.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the phone check is still open.
- [ ] **T1.18 Receive the ack.** Open an `EventSource` on `https://ntfy.sh/<ack-topic>/sse` that marks the alert acknowledged, records the seconds taken, and tells the sim the crew member is moving.
  - Done when (PLAN): the tap is logged on the dashboard and the zone clears in the sim.
  - Verify: tap **On it** on the phone and watch the log and the zone.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the phone check is still open.
- [ ] **T1.19 Fallback `web/crew.html`.** Build a page with an **On it** button that posts an `ack.json`-shaped message to the ack topic.
  - Done when: opening it from the notification and tapping **On it** completes the same loop.
  - Verify: run the loop from the phone's browser.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the phone check is still open.
- [ ] **T1.20 Go/no-go (Wed 03:00).** Test the ntfy action button on iOS. Keep it if it works; otherwise switch the notification's Click to `crew.html`.
  - Done when: the decision is written in this file under Decisions log.
  - Verify: one full loop on the iPhone using the chosen path.
  - Depends on: T1.17–T1.19.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the phone check is still open.
- [ ] **T1.21 Milestone check on the live URL.** sim → dashboard → iPhone/Watch → On it → dashboard works on https://mmuazhr.github.io/lancar/web/.
  - Done when: the full loop passes on Pages, not just localhost.
  - Verify: manual run on the live link with the phone.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the live URL check is still open.

---

## Milestone 2: Demo-ready for mentors (Wed 08:30, Muaz)

M4 Door screen, heatmap, journey view (Wed 03:30–06:00). The plan's M4 card lists two different outputs; see OQ-12.

- [x] **T2.1 Plan-ahead tab.** Show the forecast curve (the stand-in for now) for "tomorrow".
  - Done when: the tab shows the hourly curve with its low/high band, labelled stand-in.
  - Verify: the values on screen match the stand-in JSON.
  - Depends on: T1.11, OQ-8, OQ-13.
  - Note (Wed 9 Dec): the tab is called Plan ahead; the bars carry low and high whiskers.
- [x] **T2.2 Arrivals from the forecast.** The sim's arrival list is generated from `forecast.json` (the stand-in until T4.1).
  - Done when: a busier forecast hour produces more arrivals in the sim.
  - Verify: edit the stand-in curve and see the arrivals change.
  - Depends on: T1.4, OQ-7.
  - Note (Wed 9 Dec): arrivals are read from `web/data/forecast.json` (the stand-in) for the demo date.
- [x] **T2.3 Door screen.** Show "seats free / drinks ready in ~N min".
  - Done when: the message updates from live zone-state.
  - Verify: Lunch rush changes N; Zone empty shows free seats.
  - Depends on: OQ-12.
  - Note (Wed 9 Dec): it is the "Door screen says" line under the shop; `web/door.html` is the same message as its own page.
- [x] **T2.4 Heatmap.**
  - Done when: zone congestion is shown as a heat colour that tracks occupancy.
  - Verify: Lunch rush turns the queue zone hot.
  - Depends on: OQ-12.
  - Note (Wed 9 Dec): the heat strip is on the Space tab.
- [ ] **T2.5 Journey view.**
  - Done when: to be defined.
  - Verify: to be defined.
  - Depends on: OQ-12.
  - Note (Wed 9 Dec): a journey view exists on the Space tab, but what this task should show is still undefined (OQ-12), so it stays open.
- [ ] **T2.6 Mentor-ready check.** Every stand-in is visibly labelled, the page is deployed, and the demo script steps that work so far run on Pages.
  - Done when: the page can be shown to mentors without explanation of missing parts.
  - Verify: run demo script steps 1–3 on the live link.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the live URL check is still open.

---

## Milestone 3: Real forecast and real energy engine (Wed 12:30 / 14:00)

Shaqilah's, Lyn's and Caleb's tracks run in parallel from Wed 09:00.

### Shaqilah: forecast (`forecast/`)

- [ ] **T3.1 Pick the data (S1).** Choose the sales or footfall dataset and write its source and licence in `forecast/README.md`.
  - Done when: the README names the dataset, the link and the licence.
  - Verify: read the README.
- [ ] **T3.2 Hourly table + EDA (S1, 09:00–10:30).** Produce `forecast/hourly.csv` (date, hour, orders or visitors; outlet if there are several) and one EDA chart.
  - Done when: both files are merged into the repo.
  - Verify: `head forecast/hourly.csv` shows the expected columns; the chart opens.
- [ ] **T3.3 Model + accuracy (S2, 10:30–12:30).** Train on history, hold out the latest month (or last 20%), and write `forecast/accuracy.md` with the MAPE and an actual-vs-predicted chart.
  - Done when (PLAN): the test-period MAPE is written down, whatever the value.
  - Verify: read `accuracy.md`.
  - Note (Wed 9 Dec): a labelled stand-in is in web/standin or web/data; the owner's version replaces it.
- [ ] **T3.4 `forecast/forecast.json` (S2).** Forecast one demo weekday, one row per opening hour, with `low`/`high` bands, in the contract format.
  - Done when: the file validates and matches `contract/forecast.example.json` keys.
  - Verify: `python3 -m json.tool forecast/forecast.json`; spot-check the keys on 3 rows.
  - Depends on: T0.4.
  - Note (Wed 9 Dec): a labelled stand-in is in web/standin or web/data; the owner's version replaces it.
- [ ] **T3.5 Scenarios (S3, 13:30–15:30).** Apply multipliers for festive, promo, mall event and rain, each written as an assumption, and add rows to `forecast.json` per scenario.
  - Done when: each scenario has rows, and each multiplier and its reason is written down.
  - Verify: `python3 -c "import json;print(sorted({r['scenario'] for r in json.load(open('forecast/forecast.json'))}))"` lists all 5.
  - Note (Wed 9 Dec): a labelled stand-in is in web/standin or web/data; the owner's version replaces it.
- [ ] **T3.6 `forecast/roster.json` (S3).** Crew needed per hour = orders ÷ orders-per-crew-hour, within a daily cap, with part-timers on peak.
  - Done when: `crew_planned` never exceeds the cap.
  - Verify: check the max `crew_planned` against the stated cap.
  - Depends on: OQ-11.
  - Note (Wed 9 Dec): a labelled stand-in is in web/standin or web/data; the owner's version replaces it.

### Lyn: energy (`energy/`)

- [ ] **T3.7 Rules (L1, 09:00–10:00).** Write `energy/rules.md`. The main energy action is **closing a quiet zone**: when everyone fits in Seating A and no rush is forecast in the next 30 min, close Seating B and seat new customers in A. Once B is empty, its AC and lights go to eco (26°C) after ≥10 min and off after ≥30 min. Reopen B and pre-cool it to 24°C when a rush is forecast within 30 min or A is nearly full. Ventilate when CO₂ > 1000 ppm. Include the comfort guard and the baseline (all units at 24°C, open to close). Exact thresholds are Lyn's call. Add a short note for mall shops with central AC (adjust the shop's own fan-coil unit, or advice only) for the pitch.
  - Done when: every rule above is in the file, plus the mall note.
  - Verify: read it against this list.
- [ ] **T3.8 `plan()` (L2).** `energy/energy.js` exports `plan(zoneStates, forecast)` returning the `contract/energy-plan.example.json` format. Plain JS, no build step.
  - Done when: a quiet-period history returns `close` for Seating B, then `eco`, then `off`, at the rule thresholds; a forecast rush returns `reopen` with pre-cool.
  - Verify: call it with a short hand-made history (console or `node`) and check the actions.
  - Depends on: T3.7, OQ-2.
  - Note (Wed 9 Dec): a labelled stand-in is in web/standin or web/data; the owner's version replaces it.
- [ ] **T3.9 `kwh()` (L2).** Integrate kW over time for the baseline vs Lancar.
  - Done when: it returns `{"baseline": …, "lancar": …}`, and `lancar` ≤ `baseline` for a run with an empty zone.
  - Verify: call it on a short log and check both numbers.
  - Depends on: OQ-1.
  - Note (Wed 9 Dec): a labelled stand-in is in web/standin or web/data; the owner's version replaces it.
- [ ] **T3.10 AC panel (L2, done by 14:00).** Four zone cards (open or closed, temp, setpoint, AC and lights state, reason), a kWh/RM/CO₂ counter, and an energy report.
  - Done when (PLAN): in a quiet period the sim closes Seating B, its AC goes to eco, then off, and the counter moves.
  - Verify: with the sim, click Zone empty and watch.
  - Depends on: T3.8, T3.9, OQ-6, OQ-10, OQ-14.

### Caleb: numbers, deck and evidence

- [ ] **T3.11 `benefit/assumptions.csv` (C1, 09:00–11:30).** Add rows for the TNB tariff, split-AC kW, grid emission factor, crew wage RM/hour, average ticket RM and walk-out rate.
  - Done when (PLAN): every row has an official or credible source.
  - Verify: `python3 -c "import csv;r=list(csv.DictReader(open('benefit/assumptions.csv')));print(len(r),[x['name'] for x in r if not x['source_url'] or not x['date_checked']])"` prints 6 or more and `[]`.
- [ ] **T3.12 Deck skeleton (C2, 11:30–14:00).** 8–10 slides in the organisers' order, with placeholders for screenshots and numbers. Include a placeholder for how energy works in mall shops with central AC (own AC, fan-coil unit, or advice only).
  - Done when: all 8 sections have a slide.
  - Verify: page through the deck.
- [ ] **T3.13 Evidence checkpoint 1 (C3, 13:00).** Collect WorkBuddy/CodeBuddy screenshots in `evidence/<name>/` for all four people.
  - Done when: every evidence folder has at least one screenshot.
  - Verify: `ls evidence/*/`.

---

## Milestone 4: Integrated, measured, recorded (Wed 17:30)

- [ ] **T4.1 Real forecast in (M5, M, 12:30–16:00).** Swap the stand-in for `forecast/forecast.json` in the Plan-ahead tab and the arrival generator.
  - Done when: the page shows the real numbers and the stand-in label is gone.
  - Verify: the values on screen match the file.
  - Depends on: T3.4, T2.1, T2.2.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the team check is still open.
- [ ] **T4.2 Roster + Mall event in Plan-ahead (M).** Show `roster.json`. Clicking Mall event shows the plan change: one extra part-timer 12:00–15:00 and Seating B reopened and pre-cooled at 11:30 (demo step 1).
  - Done when: demo step 1 runs as written in PLAN §2.
  - Verify: click Mall event and compare to the script.
  - Depends on: T3.5, T3.6, T4.3.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the team check is still open.
- [ ] **T4.3 Real energy engine in (M5, M).** Plug in `energy/energy.js` and Lyn's panel in place of the stand-in rules.
  - Done when: demo step 3 (Zone empty → Seating B closed → eco → off, kWh moves) runs on Lyn's code.
  - Verify: run demo step 3 and confirm the stand-in code path is unused.
  - Depends on: T3.10.
  - Note (Wed 9 Dec): code is in place on branch feat/judge-ready; the team check is still open.
- [ ] **T4.4 Measurement method (S4, S, 15:30–17:30).** Write `results/how-measured.md`: the fixed arrival list, 30 seeds, the metrics (wait minutes, dirty-table minutes, walk-outs, kWh), and median and range.
  - Done when: the method is written before the numbers are produced.
  - Verify: read it.
  - Depends on: OQ-9.
- [x] **T4.5 30-seed before/after runs (M5, M).** Run the same lunch scenario per seed once without Lancar and once with it, and save `results/before-after.json`.
  - Done when: the file holds 30 × 2 runs plus the median and range per metric.
  - Verify: a short Python check counts 60 runs and recomputes the medians to the same values.
  - Depends on: T1.4, T4.4, T4.3.
  - Note (Wed 9 Dec): the runs use the stand-in energy rules; rerun them when the real engine lands.
- [x] **T4.6 Before/after card (M5, M).** Show the result card on the page (demo step 4).
  - Done when (PLAN): the numbers on the page equal the JSON.
  - Verify: compare the card to `results/before-after.json`.
  - Depends on: T4.5.
  - Note (Wed 9 Dec): the card is on the Results tab.
- [ ] **T4.7 Sense check (S4, S).** Shaqilah reviews Muaz's results JSON.
  - Done when: her sign-off, or the issues she found, are noted in `results/how-measured.md`.
  - Verify: read the note.
  - Depends on: T4.5.
- [ ] **T4.8 Architecture diagram (L3, L, 14:00–16:30).** Show sensors → 5G IoT gateway → Lancar cloud → dashboard / crew phones / AC and lights controller, with the simulated parts labelled. Save as PNG/SVG in `architecture/`.
  - Done when: the diagram is merged and every simulated part carries a label.
  - Verify: open the file.
- [ ] **T4.9 `architecture/privacy-security.md` (L3, L).** Cover: counts only and no faces leave the device; no demographics; a separate 5G lane; crew phones get tasks and are not tracked.
  - Done when: all four points are covered.
  - Verify: read it against the list.
- [ ] **T4.10 Link + phone test 1 (L4, L, 16:30–17:30).** Open the live link logged out (incognito) on 3 phones and 1 laptop.
  - Done when: the test is done and any breakage is logged.
  - Verify: the test log.
  - Depends on: OQ-15.
- [ ] **T4.11 Evidence checkpoint 2 (C3, C, 17:00).** Collect the best 3 screenshots per person and make one slide, "How WorkBuddy/CodeBuddy built Lancar".
  - Done when: 3 per person and the slide exist.
  - Verify: `ls evidence/*/`; view the slide.
- [ ] **T4.12 Deck v1 + script (C4, C, 14:00–17:30).** Fill in the real numbers from `results/` and `benefit/`, and write the 5-min script plus 5 likely Q&A answers.
  - Done when: no placeholder numbers remain.
  - Verify: each number in the deck traces to a file (see T5.1).
  - Depends on: T4.5, T3.11.
- [ ] **T4.13 Backup demo video (M7, M, 16:00–17:30).** 2 min, screen plus phone.
  - Done when: the video plays end to end and shows the full loop.
  - Verify: watch it.
  - Depends on: T4.2, T4.3, T4.6, OQ-16.

---

## Milestone 5: Freeze (Wed 18:00)

- [ ] **T5.1 Honesty audit (all).**
  - Done when:
    - Every simulated thing on the page and in the deck carries a "simulated" label.
    - There are no staff-cut, staff-surveillance or demographic claims.
    - Every deck number traces to `results/` or a sourced row in `benefit/assumptions.csv`.
  - Verify: walk the page and the deck with this checklist.
- [ ] **T5.2 Regroup call (all).** Watch the demo, review the deck, decide who pitches.
  - Done when: who pitches is written under Decisions log.
  - Verify: the decision is recorded. After this point only bug fixes and wording change.

## Milestone 6: Final PDF and link test (Wed 20:30, before the team's 21:00 stop)

- [ ] **T6.1 Final PDF (C5, C).** Export `deck/Lancar-Team02.pdf`.
  - Done when: it is merged into `deck/`.
  - Verify: open the PDF from the repo.
- [ ] **T6.2 Link + phone test 2 (L4, L, 20:30).** Repeat T4.10.
  - Done when: it passes with no open breakage.
  - Verify: the test log.

## Milestone 7: Submit (Wed 22:00)

- [ ] **T7.1 Submit (M8, M, 21:30–22:00).** Submit the deck PDF, the AI-tool evidence, the demo link and the backup video.
  - Done when: the submission is confirmed.
  - Verify: confirmation screenshot posted in Team 02.
  - Depends on: T6.1, T6.2, T4.11, T4.13.

---

## Dependencies (critical path)

```
T0.4 contract ─► T1.1–T1.7 sim ─► T1.8–T1.14 dashboard ─► T1.15–T1.21 alert loop (Wed 03:00) ─► T2.x M4 (Wed 08:30)
T3.1–T3.4 forecast ─────────────► T4.1 ─┐
T3.5–T3.6 scenarios + roster ───► T4.2 ─┤
T3.7–T3.10 energy ──────────────► T4.3 ─┼─► T4.5 30-seed runs ─► T4.6 card ─► T4.12 deck v1 ─► T5 freeze ─► T6.1 PDF ─► T7.1 submit
T4.4 method ────────────────────────────┘                                     T4.13 video ──────────────────────────┘
T3.11 benefit numbers ───────────────────────────────────────► T4.12
```

Stand-ins (T1.11, T1.12) keep Muaz unblocked overnight. If T3.4 or T3.10 slips, PLAN §7 says keep the stand-in, labelled.

## Open questions

Each one blocks or shapes the tasks listed; the plan doesn't answer it.

1. **OQ-1 `kwh()` signature.** PLAN §4 says `kwh(day)`; the L2 prompt says `kwh(log)`. Which input does it take, and in what shape? (T0.4, T3.9) **Answered:** `kwh(log)`, where `log` is the list of zone-state messages; see Decisions log.
2. **OQ-2 How `energy.js` is loaded.** "Plain JS, no build step" doesn't say ES module (`export`) or a global. Muaz's page needs to know before integration. (T0.4, T3.8, T4.3) **Answered:** plain `<script>` that sets `window.LancarEnergy = { plan, kwh }`.
3. **OQ-3 ntfy topic names.** `<alert-topic>`/`<ack-topic>` are placeholders. Public ntfy topics can be read or posted to by anyone who guesses the name, so they should be hard to guess. Who picks them, and are they kept out of the public repo? (T0.4, T1.15) **Answered:** never in the repo; random per visitor, shown as a QR code.
4. **OQ-4 Who-to-move rule.** The plan doesn't define the crew list (names such as "Dina"), where each crew member is, or how Lancar chooses who can be spared. (T1.16)
5. **OQ-5 Time-to-spill.** What counts as "reaching the walkway" (a queue length?) and "seats run out", and how is the minutes estimate computed (e.g. from the current arrival rate)? (T1.10)
6. **OQ-6 Sim speed.** Demo step 3 needs 10 and 30 simulated minutes to pass on stage. What is the sim-time to real-time ratio? (T1.4, T3.10)
7. **OQ-7 Forecast → arrivals.** How does an hourly forecast become the per-minute arrival list, and who owns that conversion? (T1.4, T2.2)
8. **OQ-8 Stand-in roster.** Demo step 1 shows a roster, but M2's stand-ins cover only the forecast curve and AC rules. Is there a roster stand-in before T3.6, or does the Plan-ahead tab show the forecast only until then? (T2.1)
9. **OQ-9 What "with Lancar" changes in the sim.** For the before/after runs: how fast does crew respond to an alert, how are walk-outs modelled, and is the "without" run the 24°C baseline for kWh? (T4.4, T4.5)
10. **OQ-10 RM and CO₂ before Caleb's numbers.** The panel counter needs the tariff and emission factor from T3.11. Use labelled placeholder constants until then? (T3.10)
11. **OQ-11 Roster constants.** Orders-per-crew-hour and the daily cap are "e.g." values (6 crew, AM/PM shifts). Shaqilah to set them. (T3.6)
12. **OQ-12 M4 scope.** The card's title says door screen, heatmap and journey view; its output line says Plan-ahead tab plus forecast-driven arrivals. Which are in M4? Where does the door screen render (a panel on the page, or its own page)? What is the "journey view", and what data draws the heatmap? (T2.3–T2.5)
13. **OQ-13 Who builds the Plan-ahead tab UI.** M2 calls it "Shaqilah's Plan-ahead tab"; M4 lists it as Muaz's output. (T1.13, T2.1)
14. **OQ-14 Daily or weekly energy report.** The pillar table says weekly; L2 says daily. (T3.10)
15. **OQ-15 Where link-test breakage is logged.** The plan says "log any breakage" without a place. (T4.10, T6.2)
16. **OQ-16 Where the backup video lives.** It is a submission item, but no path is given; a video may be too large for the repo. (T4.13)
17. **OQ-17 Missing M6.** Muaz's cards jump from M5 to M7. Is a task missing, or is it just numbering?
18. **OQ-18 Mentoring time.** The deck says 09:00–11:00 and the KrackedDevs email says 11:00–13:00. The plan says be free for both; confirm with the organisers if possible. **Answered:** booked Wed 9 Dec 9:30–9:45, Room 3 (see Decisions log).

## Decisions log

Record answers to the open questions and the go/no-go calls here, with time and who decided.

| When | Decision | By |
|---|---|---|
| Tue 8 Dec 21:40 | Energy: the demo shop is a shoplot with its own AC per zone. The main energy action is closing a quiet zone (Seating B → seat everyone in A, then B's AC and lights go eco, then off). Mall shops with central AC are covered in the pitch, not the demo. Lyn told in Team 02. | Muaz |
| Tue 8 Dec 21:45 | Mentor slot booked on the organisers' sheet: Wed 9 Dec 9:30–9:45, Room 3 (Mentor Group C). Answers OQ-18. Team told in Team 02. | Muaz |
| Tue 8 Dec 22:30 | Data contract frozen. `kwh(log)` takes the list of zone-state messages and returns `{baseline, lancar}` in kWh; each sensor entry gains `kw_baseline` (the unit's draw if always on at 24°C). `energy.js` is a plain script that sets `window.LancarEnergy = { plan, kwh }`. ntfy topic names stay out of the repo: random per visitor, shown as a QR code. `contract/energy-plan.example.json` now shows `close`, `eco` and `reopen`. Team not yet told. | Muaz |
