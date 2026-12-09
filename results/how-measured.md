# Method behind the simulated numbers

Everything here is **simulated**. We measured no real shop or crew, and no real air-conditioning unit. The forecast and the energy rules are stand-ins until the team's own versions are ready. Rerun the scripts then.

## The three files

| File | Made by | Holds |
|---|---|---|
| `before-after-app.json` | `node web/tests/run-app-orders.js` | Rush mornings with one order in three placed on the app: two crews with no Lancar, and Lancar. **Quote this one.** |
| `before-after.json` | `node web/tests/run-before-after.js` | The earlier study: every order taken at the counter |
| `energy-day.json` | `node web/tests/run-energy-day.js` | Air-conditioning energy over one full day, app orders included |

All three scripts are deterministic. One seed is one fixed list of customers, so two runs of the same seed differ only in what the crew and Lancar do.

## Method

- Arrivals follow the stand-in forecast for a normal Wednesday. The public sales data behind it peaks in the morning (08:00 to 10:00), so each run covers 07:30 to 10:30.
- "Rush" multiplies arrivals by 2.5 for 25 minutes from 08:10. We chose that size by hand.
- The crew is one person on the till, two baristas and one floater who starts at 08:20. The bar has room for two baristas and one helper.
- **App orders.** 33% of orders are placed on the app. They are a share of the forecast's orders, not extra ones. The figure is the share of transactions Starbucks reports as mobile orders in its US company-operated stores for Q3 FY26 ([Card, Loyalty & Mobile Dashboard](https://s203.q4cdn.com/326826266/files/doc_financials/2026/q3/Q3-FY26-Digital-IR-Dashboard.pdf), updated 7 July 2026). It is one chain in one country, so the file also holds runs at 20% and 50%.
- An app order reaches the bar 3 to 8 minutes before its customer walks in. We set that lead time by hand. The customer skips the queue, and sits in as often as a walk-in does.
- A customer with a drink and no table leaves after 8 minutes. A customer who finds 14 or more people queueing does not join. "Customers lost" is the sum of the two. With app orders the queue rarely gets that long, so nearly all the customers lost are the ones with no seat.
- **Same crew, no Lancar** (`bar_first`): the floater helps on the bar while 3 or more drinks are waiting to be made, and walks the tables every 10 minutes otherwise. A free barista or floater clears tables when the queue is empty and no drink is waiting to be made or collected (an app drink on the shelf counts as waiting). The till person stays at the till. The Lancar run has the same crew with the same habits.
- **Stricter crew, no Lancar** (`rounds`): the floater walks the tables every 10 minutes whatever the bar is doing.
- **Lancar** sends one person to clear tables when a seating zone is about to cost a customer. It picks the floater while the bar has room. When the bar is loaded and 4 or fewer people are queueing, it picks the till person and the counter pauses until they are back. Otherwise one barista goes; the baristas take turns and the last one stays at the bar.
- The job takes the person off their station for as long as it lasts.
- The crew member taps **On it** 8 seconds after the alert. We assumed that figure and have not yet timed it on a real phone.
- We chose the rules on mornings 1 to 30. Letting the till person go did not cut customers lost there: 5 with it, 5 with the floater always sent first. It was kept because drinks came out faster (order to drink 6.2 to 4.8 minutes, app customer's wait 2.05 to 1.3) for a longer wait to order (1.95 to 3.35). Queue limits of 2, 4 and 8 lost about the same number of customers, and 4 was kept as the longest queue we would ask to wait. Then we ran mornings 91 to 120 once. No earlier run had used those mornings.
- **The floor manager asks the forecast (the rule the files now hold).** When a seating zone has had 3 or more dirty tables for 30 seconds and nobody is standing with a drink and no seat, Lancar asks the hourly forecast how many sit-in customers are coming in the next 10 minutes: the forecast's arrivals in that window times the simulator's sit-in share of one in two. It sends someone to clear if the clean tables in the shop are fewer than that, and otherwise waits 60 seconds, or until that zone's dirty or clean count changes, and asks again. Someone standing with no seat gets a person without asking, once that zone has had 3 or more dirty tables for 30 seconds. The forecast knows nothing of a rush, so on rush mornings its answer is too low. The margin of spare tables (0, 1, 2 or 3) was chosen on mornings 2001 to 2300; 0 did best there, and none of the four did as well as the earlier rule on in-shop waiting. On 300 fresh mornings (10001 to 10300, three in four with a rush) it lost the same customers as the earlier rule (median 2 against 2), and in-shop waiting was 0.02 minutes per drink higher (median 4.29 against 4.27, higher on 158 mornings). It sent someone to clear tables about 1.4 more times a morning. The figures for mornings 10001 to 10300 and 121 to 150 were measured with the comparison harness on branch `feat/trained-decision` at commit `5a190c3`, with each drink pausing while its maker is away, the customers still waiting at the end of the run counted, and the rush start drawn for each morning; that harness is not in this repo's main code, so those figures cannot be reproduced from the run scripts here. On the held-back mornings 121 to 150, run once after the setting was frozen, it did worse: median customers lost 3.5 against 3, in-shop waiting 5.00 against 4.94 minutes, higher on 19 of 30. It became the default after those results were seen. The numbers in the files below are this rule's, and for mornings 61 to 90 and 91 to 120 they are its first run on those mornings. The figures in the sections below are read from those files. The earlier rule is still in the code (`fm: "off"`, page `?fm=off`).

## What to quote: rush mornings 91 to 120, median of 30

Quote the `holdout_seeds_91_120` block of `before-after-app.json`.

| | Same crew, no Lancar | Stricter crew, no Lancar | With Lancar |
|---|---|---|---|
| Customers lost | 22 | 7 | 5 |
| Table-minutes left dirty | 624 | 447 | 343 |
| Person-minutes standing with a drink and no seat | 191 | 120 | 80 |
| Order to drink, counter customers, minutes | 3.95 | 5.2 | 4.15 |
| App customer's wait after walking in, minutes | 0.7 | 1.55 | 0.9 |
| Wait to order, minutes | 2.25 | 2.25 | 3.4 |
| Drinks served | 147.5 | 147.5 | 147 |

Lancar lost fewer customers than the same crew on 30 of 30 mornings. Against the stricter crew it lost fewer on 25, more on 1 and the same on 4. A median morning has 11 alerts.

On the mornings the rules were chosen on (1 to 30): 26, 7 and 5.

## What it costs

- **Ordering takes longer on all 30 mornings**, about a minute in the median (2.25 to 3.4). The counter takes no orders while the till person clears tables.
- **Against the same crew, drinks are no faster.** Order to drink is 3.95 minutes without Lancar and 4.15 with it, longer on 17 mornings and shorter on 9. The gain is in customers kept and tables cleared.
- **Against the stricter crew, the gain in customers is small**: 7 to 5. What Lancar adds there is the drink, 5.2 minutes down to 4.15, and the app customer's wait, 1.55 down to 0.9.
- **The result depends on how app customers behave.** In a run where no app customer sits in (`app_takeaway_only`; this also reshuffles which customers are the app ones), the same crew loses 11, the stricter crew 1 and Lancar 0, and against the stricter crew Lancar is better on 10 mornings and worse on 6. At a 20% app share the three lose 14.5, 8 and 6.5; at 50%, 25, 7 and 5.5.
- **On a morning with no rush** the three lose 1, 0.5 and 0, and ordering takes 0.75 of a minute with Lancar against 0.4.
- **Pausing the counter is not what saves the customers.** On mornings 91 to 120 the earlier rule, which sends the floater first and never leaves the till (`lancar_floater_first`), also lost 5: fewer than the pausing rule on 11 mornings, more on 10. What the pause buys is the drink: order to drink 5.6 minutes down to 4.15 (shorter on 29 mornings), the app customer's wait 1.75 down to 0.9. What it pays is the wait to order, 2.25 up to 3.4 on all 30.
- **The paused counter lengthens the queue.** A newcomer walked past a queue of 14 on 6 mornings with Lancar and on 2 with any of the other three. Those customers are inside the customers-lost figure.
- **Slightly fewer drinks.** Drinks served is lower with Lancar on 7 of the 30 mornings and never higher (median 147 against 147.5).
- **The second till rarely opens.** With app orders the queue is usually short: the alert that sends a handheld till to the queue went out 5 times in the 30 mornings. It does most of the work in the walk-in-only study below.

## The earlier study: every order at the counter

`before-after.json`, block `holdout_seeds_61_90`. Same shop, no app orders, the rules as they were before the till person could be sent, with the floor manager asking the forecast before clearing tables. "Without Lancar" there is the same crew as `bar_first` above.

| | Without Lancar | With Lancar | Mornings out of 30 where it got better |
|---|---|---|---|
| Customers lost | 12.5 | 6.5 | 25 (worse on 3, same on 2) |
| of those, did not join the queue | 9.5 | 5 | 25 |
| of those, left with no seat | 2 | 2 | 12 (worse on 9) |
| Drinks served | 135.5 | 139 | 25 |
| Table-minutes left dirty | 425 | 354 | 28 |
| Wait to reach the till, minutes | 4.55 | 3.8 | 29 |
| Wait for a drink, minutes | 2.4 | 3.1 | 0 (longer on 30) |

There the queue is the problem. Lancar sends the floater to open a second till on a handheld, only while the bar has fewer than 3 drinks waiting, and the drink takes longer because more orders reach the bar. The first version of the demo page (`web/classic.html`, Results tab) replays these 30 mornings in the browser. We chose those settings on mornings 1 to 30 and ran 61 to 90 once.

In the same file, the `crew_order_point` arm has no Lancar and a floater who takes orders on the 10-minute round when the queue is past the door. It loses 21.5 customers, 17 of them with no seat: the crowd moves from the queue to the tables.

## What not to quote

- **22 to 5 without the stricter crew beside it.** The same crew's habit of protecting the bar is what costs it the tables. Give both baselines.
- **`no_rounds` blocks** in `before-after.json`. They assume a crew that leaves tables alone until the shop is empty.
- **`link_what_if` as a speed claim.** On the assumed shared Wi-Fi link the first alert goes out about 2 minutes later in the median, and customers lost go from 10.5 to 11.5, which is inside the spread between mornings. The case for 5G here is a link that belongs to the shop and needs no cabling.
- **The predictive variant.** Alerting on a 5-minute trend as well as on a threshold lost 7 customers against 6.5 on mornings 61 to 90, so it is not used. The page still shows the trend as a tag on the model.
- **Any ringgit or CO₂ figure.** `benefit/assumptions.csv` has no sourced tariff or grid factor yet.

## Energy: one full day, 06:00 to 21:00, median of 30 days

One order in three is placed on the app here too. Before app orders were added the same rules gave 79.9 kWh and 4.9%.

| | All units on at 24 °C | Lancar deciding by zone |
|---|---|---|
| Air-conditioning energy, kWh | 84.0 | 80.1 |
| Saved | | about 4 kWh, 4.7% (lowest day 3.6%, highest 6.0%) |
| Hours Seating B was closed | 0 | 6.5 |
| Person-minutes in a zone above 26 °C | 0 | 0 |

- The saving comes from closing Seating B while it is empty and no rush is forecast. Its unit is never switched off while the shop is open: the set temperature goes from 24 °C to 26 °C (eco) once the zone has been empty for 12 minutes, and back to 24 °C before a forecast rush or as soon as Seating A runs short of tables.
- An earlier version of the rules also switched the unit off after 30 empty minutes. That saved more (9.3%, before app orders were in the simulator) but left people in a warm zone for a median of 35 person-minutes a day after it reopened. We dropped it. Those two figures are from the `results/energy-day.json` of commit `c4cb92b`, not from the current file.
- On none of the 30 days did more customers walk out under the energy rules than with all units on.
- We set the power drawn per zone and mode by hand in `web/js/sim.js`. Trust the percentage more than the kWh.

## Still to measure for real

- A push alert on a phone over mobile data: seconds to arrive, seconds to **On it**. Replace the assumed 8 seconds and rerun.
- Tariff and grid emission factor, with sources, in `benefit/assumptions.csv`.
