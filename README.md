# Lancar

Team 02, AI NXT 2026. Challenge 01: Intelligent Visitor Flow and Space Utilisation.

**In a rush, a café has one spare pair of hands. Lancar tells them where to stand.**

Live demo: https://mmuazhr.github.io/lancar/ (press **Play the guided run**, about 80 seconds)

## The problem

Two delayed trains reach the station next door, and both crowds walk into a mall café with four crew. The shift supervisor is on the bar with their head down. Cups pile up on the tables, the queue reaches the mall walkway, and customers leave. Somebody should move, and nobody with a free moment can see the whole floor.

CCTV records the rush, and no one on shift has time to watch it. A queue-number screen tells customers how long and tells the crew nothing, and the roster dates from last week.

## What we built

Every 2 seconds Lancar reads counts from four zones of the shop: people in the queue, drinks waiting at pickup, and clean and dirty tables in two seating zones.

1. **Sends one person.** When a zone is about to cost a customer, one crew member gets an alert on their phone with the reason and why they were picked: "Queue is 9, 1 past the door. The bar has 2 drinks waiting and can take more orders. Ben is the floater, so Chong and Dina stay on the bar."
2. **Says when nobody should move.** If the bar is already behind, taking orders along the queue would only move the crowd to pickup, so Lancar tells the supervisor the shop is at capacity and sends nobody.
3. **Checks what happened.** Each alert in the log ends with its result from the same counts: "3 dirty → 0 in 4 min 20 s".

Lancar also runs an hourly demand forecast and uses it to set the roster and pre-cool a zone before a rush. The board sets the people who joined the queue in the last 10 minutes beside that forecast, so a rush no forecast could know about shows within minutes. It closes an empty zone to save air-conditioning, and a door screen tells the next customer where there is a seat.

The camera, the sensors and the 5G link are **simulated**, and the page labels them. The alert to a linked crew phone is real: scan the code and it arrives over mobile data.

## How it works

```mermaid
flowchart LR
  S["Camera and sensors<br/>(simulated)"] -- "counts for 4 zones every 2 s,<br/>no picture leaves the shop" --> G["5G gateway<br/>(simulated)"]
  G --> L["Lancar<br/>rules, forecast, energy plan"]
  L -- "one alert, one person,<br/>the reason" --> P["Crew phone<br/>(real, mobile data)"]
  P -- "On it" --> L
  L --> D["Door screen"]
  L --> A["Air-conditioning<br/>by zone"]
```

One message is about 850 bytes. One sensor-class (RedCap) SIM in a gateway carries it, on a slice or private APN apart from public traffic, and no video leaves the shop. If the feed stops for 30 seconds, Lancar holds its alerts and keeps the last counts on screen, with each zone marked unknown. Press **Cut the feed 90 s** on the page to see it.

## With and without Lancar

Simulated: 30 rush mornings that the alert settings had never seen, each run twice, with and without Lancar. Medians. The air-conditioning row is from 30 separate full-day runs.

| | Without Lancar | With Lancar |
|---|---|---|
| Customers lost per rush morning | 12.5 | 7 |
| Drinks served | 135.5 | 139 |
| Table-minutes left dirty | 425 | 360 |
| Wait for a drink, minutes | 2.4 | 3.1 |
| Air-conditioning per day, kWh | 84.0 | 76.2 |

Customers lost fell on 26 of 30 mornings and rose on 1. Drinks took longer on all 30, because taking orders along the queue feeds the bar faster than two baristas can pour. The Results tab on the page replays the 30 mornings in your browser and lists what got worse. Method, assumptions and what not to quote: [results/how-measured.md](results/how-measured.md).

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

- Plain HTML, CSS and JavaScript, with one canvas for the shop floor and no framework or server.
- A seeded simulator (`web/js/sim.js`): the same seed gives the same customers, so two runs differ only in what Lancar does.
- The decision rules (`web/js/rules.js`) read the zone-state message in [contract/](contract/) and nothing else.
- Demand forecast: a Poisson regression on hour, weekday and the same hour over the previous four weeks, trained on the public Maven Roasters coffee-shop sales data (CC0) in [data/](data/). On 28 days it never saw, it flags 55 of 72 rush hours with 29 false alarms, against 40 with 25 for copying last week.
- Crew alert: [ntfy.sh](https://ntfy.sh) push to a phone, with a QR code to link it.
- Hosting: GitHub Pages.

## Team

| | Owns |
|---|---|
| Muaz | `web/` (simulator, rules, dashboard, crew alert) |
| Shaqilah | `forecast/`, `results/` |
| Lyn | `energy/`, `architecture/` |
| Caleb | `benefit/`, `deck/` |

Plan, tasks and schedule: [PLAN.md](PLAN.md). WorkBuddy and CodeBuddy screenshots from the build are in [evidence/](evidence/), one folder per person.

