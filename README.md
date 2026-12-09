# Lancar

Team 02, AI NXT 2026. Challenge 01: Intelligent Visitor Flow and Space Utilisation.

**In a rush, a café has one spare pair of hands. Lancar tells them where to stand.**

Live demo: https://mmuazhr.github.io/lancar/ (press **Play the guided run**, about 85 seconds)

## The problem

Two delayed trains reach the station next door, and both crowds walk into a mall café with four crew. The shift supervisor is on the bar with their head down. Cups pile up on the tables, the queue reaches the mall walkway, and customers leave. Somebody should move, and nobody with a free moment can see the whole floor.

CCTV records the rush, and no one on shift has time to watch it. A queue-number screen tells customers how long and tells the crew nothing, and the roster dates from last week.

## What we built

Four cameras watch four zones of the shop. Every 2 seconds Lancar gets a count from each: people in the queue, drinks waiting at pickup, and clean and dirty tables in two seating zones. A fifth camera outside the door counts who comes in and who walks on, which is how a shop would measure the customers it loses. Lancar gets counts, never pictures. One order in three comes in on the app and goes straight to the bar, so the bar can be full while the queue is short.

1. **Sends one person.** When a zone is about to cost a customer, one crew member gets an alert on their watch or phone with the reason and why they were picked: "3 dirty tables, 1 clean table left. Aina is on the till and only 1 is queueing, so the counter pauses and Chong, Dina and Ben stay on the bar." Lancar picks whoever the shop can best spare that minute: the floater, the till person while the queue is short, or one barista. The baristas take turns and the last one never leaves the bar.
2. **Says when nobody should move.** When the queue is long and the bar has room, one person opens a second till on a handheld. If the bar is already behind, that would only move the crowd to pickup, so Lancar tells the supervisor the shop is at capacity and sends nobody.
3. **Checks what happened.** Each alert in the log ends with its result from the same counts: "3 dirty → 0 in 3 min 20 s".

Lancar also runs an hourly demand forecast and uses it to set the roster and pre-cool a zone before a rush. It compares the people who joined the queue in the last 10 minutes with that forecast, so a rush no forecast could know about shows within minutes. A door sign tells the next customer where there is a seat and how long the wait is.

When a seating zone is empty and no rush is forecast, Lancar closes it: the lights dim, and once it has been empty for 12 minutes the air-conditioning goes from 24 °C to 26 °C. Nothing is switched off, so the shop never looks shut. In the simulated days nobody sat in a zone above 26 °C.

The page shows one shop three ways: the door sign the customer reads, the watch the crew member wears, and the phone the owner checks. Click a camera on the model to see what it counts.

The shop, the cameras, the 5G link and the AI that counts people are **simulated**, and the page labels them. The camera pictures are drawn from the simulator; there is no real video and no real detector in this prototype. The forecast is a real trained model, the decision rules are real code, and the alert to a linked crew phone is real: scan the code and it arrives over mobile data.

## How it works

```mermaid
flowchart LR
  C["5 cameras, each with a SIM<br/>(simulated)"] -- "video upstream<br/>over 5G (simulated)" --> E["AI at the operator's edge<br/>(simulated)"]
  E -- "counts for 4 zones every 2 s,<br/>frames dropped" --> L["Lancar<br/>rules, forecast, energy plan"]
  L -- "one alert, one person,<br/>the reason" --> P["Crew watch or phone<br/>(real phone, mobile data)"]
  P -- "On it" --> L
  L --> D["Door sign"]
  L --> O["Owner's phone:<br/>what Lancar did"]
  L --> A["Air-conditioning and lights<br/>by zone"]
```

Each camera has its own SIM and sends video upstream over 5G. The AI that counts people runs at the operator's network edge, so a rented shop unit needs no server and no cable run, and mall Wi-Fi shared with every shopper is not in the path. A fixed camera sending 2 to 4 Mbps upstream is a use 5G RedCap was specified for ([Ericsson on 3GPP Release 17, Table I](https://arxiv.org/abs/2203.05634)). Frames are analysed and dropped; only the counts are kept.

If the counts stop for 30 seconds, Lancar holds its alerts and marks each zone unknown, and the door sign stops sending customers to tables. Press **Cut the feed 90 s** on the page to see it, or **Block a camera** to lose one zone.

## With and without Lancar

Simulated: 30 rush mornings that the rules had never seen, with one order in three placed on the app (33%, the share Starbucks reports for its US company-operated stores). Each morning is the same customers run three ways. Medians.

| | Same crew, no Lancar | Stricter crew, no Lancar | With Lancar |
|---|---|---|---|
| Customers lost per rush morning | 22 | 7 | 5 |
| Table-minutes left dirty | 624 | 447 | 358 |
| Order to drink, minutes | 4.0 | 5.2 | 4.1 |
| App customer's wait, minutes | 0.7 | 1.6 | 0.8 |
| Wait to order, minutes | 2.3 | 2.3 | 3.3 |

The same crew helps on the bar when it is behind and walks the tables otherwise; in a rush its tables stay dirty and customers leave with no seat. The stricter crew walks the tables every 10 minutes whatever the bar is doing, and its drinks slow down. Lancar decides minute by minute: its tables are clearer than either crew's and its drinks are almost as fast as the same crew's. It lost fewer customers than the same crew on all 30 mornings, and fewer than the stricter crew on 25, more on 2.

What it costs: ordering takes about a minute longer on every morning, because the counter pauses while the till person clears tables. The longer queue turned a newcomer away on 7 mornings against 2, and on 9 mornings Lancar served fewer drinks, never more (median 146.5 against 147.5). Pausing the counter is not what saves the customers: an earlier rule that never left the till also lost 5. It is what keeps the drinks fast, 4.1 minutes against 5.6.

Air-conditioning, from 30 separate full-day runs: 84.0 kWh a day with every unit on, 80.1 kWh with Lancar closing the empty zone.

**More → Results** on the page plots each of the 30 mornings and marks what got worse. Method, assumptions, the earlier walk-in-only study and what not to quote: [results/how-measured.md](results/how-measured.md).

## Run it

```bash
git clone https://github.com/mmuazhr/lancar.git
cd lancar
python3 -m http.server 8000
```

Open http://localhost:8000/web/. There is no build step and nothing to install. The page also opens straight from disk (`web/index.html`). The first version of the page is kept at `web/classic.html`; it runs the shop as it was before app orders were added, except that its Energy tab reads the current energy file.

To re-run the checks and the measurements (Node 18 or newer):

```bash
for t in web/tests/check-*.js; do node "$t"; done
node web/tests/run-app-orders.js
node web/tests/run-before-after.js
node web/tests/run-energy-day.js
```

## Tech

- Plain HTML, CSS and JavaScript, with the shop drawn on a canvas as a paper model. No framework and no server.
- A seeded simulator (`web/js/sim.js`): the same seed gives the same customers, so two runs differ only in what Lancar does.
- The decision rules (`web/js/rules.js`) read the zone-state message in [contract/](contract/) and nothing else.
- Demand forecast: a Poisson regression on hour, weekday and the same hour over the previous four weeks, trained on the public Maven Roasters coffee-shop sales data (CC0) in [data/](data/). On 28 days it never saw, it flags 55 of 72 rush hours with 29 false alarms, against 40 with 25 for copying last week.
- Crew alert: [ntfy.sh](https://ntfy.sh) push to a phone, with a QR code to link it.
- Hosting: GitHub Pages.

## Team

| | Owns |
|---|---|
| Muaz | `web/` (simulator, rules, the demo page, crew alert) |
| Shaqilah | `forecast/`, `results/` |
| Lyn | `energy/`, `architecture/` |
| Caleb | `benefit/`, `deck/` |

Plan, tasks and schedule: [PLAN.md](PLAN.md). WorkBuddy and CodeBuddy screenshots from the build are in [evidence/](evidence/), one folder per person.

