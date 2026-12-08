# Lancar

Team 02, AI NXT 2026. Challenge 01: Intelligent Visitor Flow and Space Utilisation.

**In a rush, a café has one spare pair of hands. Lancar tells them where to stand.**

Live demo: https://mmuazhr.github.io/lancar/ (press **Play the guided run**, about 80 seconds)

## The problem

A lecture ends next door and the room empties into a café with four crew. The shift supervisor is on the bar with their head down. Cups pile up on the tables, the queue reaches the mall walkway, and customers leave. Somebody should move, and nobody with a free moment can see the whole floor.

Today's tools miss it. CCTV records the rush, and no one on shift has time to watch it. A queue-number screen tells customers how long, and tells the crew nothing. The roster was written last week.

## What we built

Lancar reads four counts from the shop every 2 seconds: people in the queue, drinks waiting at pickup, and clean and dirty tables in each seating zone. From those it does three things.

1. **Sends one person.** When a zone is about to cost a customer, one crew member gets an alert on their phone with the reason and why they were picked: "Queue is 9, 1 past the door. Ben is the floater, so Chong and Dina stay on the bar."
2. **Says when nobody should move.** If the bar is already behind, a second order point would only move the crowd, so Lancar tells the supervisor the shop is at capacity and sends nobody.
3. **Measures what happened.** Each alert in the log ends with its result from the same counts: "3 dirty → 0 in 4 min 20 s".

Around that loop: an hourly demand forecast that sets the roster and pre-cools a zone before a rush, air-conditioning that closes an empty zone, and a door screen that tells the next customer where there is a seat.

The camera, the sensors and the 5G link are **simulated**, and the page labels them. The alert to the crew phone is real: scan the code and it arrives over mobile data.

## How it works

```mermaid
flowchart LR
  S["Camera and sensors<br/>(simulated)"] -- "4 counts every 2 s,<br/>no picture leaves the shop" --> G["5G gateway<br/>(simulated)"]
  G --> L["Lancar<br/>rules, forecast, energy plan"]
  L -- "one alert, one person,<br/>the reason" --> P["Crew phone<br/>(real, mobile data)"]
  P -- "On it" --> L
  L --> D["Door screen"]
  L --> A["Air-conditioning<br/>by zone"]
```

One message is about 850 bytes. A sensor-class 5G link carries it; nothing here needs video. If the link drops for 30 seconds, Lancar marks each zone unknown, keeps the last counts on screen and holds its alerts. Press **Cut the feed** on the page to see it.

## What changed, measured

Simulated: 30 rush mornings that the alert settings had never seen, each run twice, with and without Lancar. Medians.

| | Without Lancar | With Lancar |
|---|---|---|
| Customers lost per rush morning | 12.5 | 7 |
| Drinks served | 135.5 | 139 |
| Table-minutes left dirty | 425 | 360 |
| Wait for a drink, minutes | 2.4 | 3.1 |
| Air-conditioning per day, kWh | 84.0 | 76.2 |

Customers lost fell on 26 of 30 mornings and rose on 1. Drinks took longer on all 30: a second order point feeds the bar faster than two baristas can pour. The Results tab on the page replays the 30 mornings in your browser and lists what got worse. Method, assumptions and what not to quote: [results/how-measured.md](results/how-measured.md).

## Run it

```bash
git clone https://github.com/mmuazhr/lancar.git
cd lancar
python3 -m http.server 8000
```

Open http://localhost:8000/web/. There is no build step and nothing to install. The page also opens straight from disk (`web/index.html`).

To re-run the checks and the measurements (Node 18 or newer):

```bash
for t in web/tests/check-*.js; do node "$t"; done
node web/tests/run-before-after.js
```

## Tech

- Plain HTML, CSS and JavaScript. One canvas for the shop floor. No framework and no server.
- A seeded simulator (`web/js/sim.js`): the same seed gives the same customers, so two runs differ only in what Lancar does.
- The decision rules (`web/js/rules.js`) read the zone-state message in [contract/](contract/) and nothing else.
- Demand forecast: a Poisson regression on hour, weekday and the same hour over the previous four weeks, trained on the public Maven Roasters coffee-shop sales data (CC0) in [data/](data/). On 28 days it never saw, it flags 55 of 72 rush hours, against 40 for copying last week.
- Crew alert: [ntfy.sh](https://ntfy.sh) push to a phone, with a QR code to link it.
- Hosting: GitHub Pages.

## Team

| | Owns |
|---|---|
| Muaz | `web/` (simulator, rules, dashboard, crew alert) |
| Shaqilah | `forecast/`, `results/` |
| Lyn | `energy/`, `architecture/` |
| Caleb | `benefit/`, `deck/` |

Plan, tasks and schedule: [PLAN.md](PLAN.md). Proof of tool use: `evidence/<name>/`.

## For the team: how to add your work (no git needed)

1. Sign in to GitHub, open https://github.com/mmuazhr/lancar and press **Fork** (once).
2. In your fork, open your folder → **Add file → Upload files** → commit.
3. Press **Contribute → Open pull request**. Muaz merges it.

Only touch your own folder. Before uploading, press **Sync fork** so your copy has Muaz's latest changes. Nothing reaches the live demo until it is merged.
