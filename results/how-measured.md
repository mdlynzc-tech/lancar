# Method behind the simulated numbers

Everything here is **simulated**. We measured no real shop or crew, and no real air-conditioning unit. The forecast and the energy rules are stand-ins until the team's own versions are ready. Rerun both scripts then.

## The two files

| File | Made by | Holds |
|---|---|---|
| `before-after.json` | `node web/tests/run-before-after.js` | Crew alerts and the roster plan, with and without Lancar |
| `energy-day.json` | `node web/tests/run-energy-day.js` | Air-conditioning energy over one full day |

Both scripts are deterministic. One seed is one fixed list of customers, so two runs of the same seed differ only in what Lancar does. The first version of the demo page (`web/classic.html`, Results tab) replays mornings 61 to 90 in the browser and compares them with the stored file.

## Method

- Arrivals follow the stand-in forecast for a normal Wednesday. The public sales data behind it peaks in the morning (08:00 to 10:00), so each run covers 07:30 to 10:30.
- "Rush" multiplies arrivals by 2.5 for 25 minutes from 08:10. We chose that size by hand.
- The crew is one person on the till, two baristas and one floater who starts at 08:20.
- "Without Lancar" is a crew that already walks the tables every 10 minutes. A weaker baseline, a crew that leaves tables alone until the shop is empty, is in the file and we do not quote it.
- A customer who finds 14 or more people queueing (6 of them out in the walkway) does not join. A customer with a drink and no table leaves after 8 minutes. "Customers lost" is the sum of the two.
- Lancar can ask for two things. It can send someone to clear tables, and it can send the floater to take orders along the queue with a handheld. It asks for the second only while the bar has fewer than 3 drinks waiting. Lancar leaves the last barista at the bar.
- Either job takes the person off their station for as long as it lasts.
- The crew member taps **On it** 8 seconds after the alert. We assumed that figure and have not yet timed it on a real phone.
- We chose the alert settings on mornings 1 to 30, then ran mornings 61 to 90 once with those settings. We looked at mornings 31 to 60 while choosing earlier settings, so the file marks them "seen before".

## What to quote: rush mornings 61 to 90, median of 30

Quote the `holdout_seeds_61_90` block.

| | Without Lancar | With Lancar (live alerts, same roster) | Mornings out of 30 where it got better |
|---|---|---|---|
| Customers lost | 12.5 | 7 | 26 (worse on 1, same on 3) |
| of those, did not join the queue | 9.5 | 5 | 24 |
| of those, left with no seat | 2 | 2 | 14 (worse on 7) |
| Drinks served | 135.5 | 139 | 24 |
| Table-minutes left dirty | 425 | 360 | 28 |
| Wait to reach the till, minutes | 4.55 | 3.75 | 29 |
| Wait for a drink, minutes | 2.4 | 3.1 | 0 (longer on 30) |

A median morning has 11 alerts, 2 of them to the queue, and 5 notes to the supervisor saying the shop is at capacity.

The same settings on the mornings they were chosen on (1 to 30): customers lost 15.5 without Lancar and 10 with it, better on 28 of 30. On mornings 31 to 60: 16.5 and 11.5, better on 30 of 30.

## What it costs

- **Drinks take longer on all 30 mornings**, 0.7 of a minute in the median. Taking orders along the queue feeds the bar faster than two baristas can pour.
- **The number who left with no seat does not improve.** The median is 2 in both columns. The gain is in customers who would have walked past a long queue.
- **The gain depends on the 14-in-queue assumption.** We set it by hand, and no run varies it.
- **The roster plan adds little by itself.** With one extra part-timer and no alerts, the shop loses 12.5 customers, the same as without Lancar. With alerts it loses 6.5, and 3.5 of those left with no seat.

## A crew that takes orders along the queue by itself

The `crew_order_point` arm has no Lancar. Its floater takes orders on the 10-minute round when the queue is past the door. It serves about as many drinks (140) and loses 21.5 customers, 17 of whom left with no seat. Its tables stay dirty for 568 table-minutes against 360 with Lancar. In this arm the crowd moves from the queue to the tables. Lancar sends nobody to the queue while the bar has 3 or more drinks waiting.

## What not to quote

- **`no_rounds` blocks.** They assume a crew that leaves tables alone until the shop is empty. We kept them as the weakest baseline.
- **`link_what_if` as a speed claim.** On the assumed shared Wi-Fi link the first alert goes out about 2 minutes later in the median, and customers lost go from 10 to 11, which is inside the spread between mornings. The case for 5G here is a link that belongs to the shop and needs no cabling.
- **The predictive variant.** Alerting on a 5-minute trend as well as on a threshold lost 7.5 customers against 7 on mornings 61 to 90, so it is not used. The page still shows the trend as a tag on the model.
- **Any ringgit or CO₂ figure.** `benefit/assumptions.csv` has no sourced tariff or grid factor yet.

## Energy: one full day, 06:00 to 21:00, median of 30 days

| | All units on at 24 °C | Lancar deciding by zone |
|---|---|---|
| Air-conditioning energy, kWh | 84.0 | 79.9 |
| Saved | | 4.1 kWh, 4.9% (lowest day 3.6%, highest 5.8%) |
| Hours Seating B was closed | 0 | 6.8 |
| Person-minutes in a zone above 26 °C | 0 | 0 |

- The saving comes from closing Seating B while it is empty and no rush is forecast. Its unit is never switched off while the shop is open: the set temperature goes from 24 °C to 26 °C (eco) once the zone has been empty for 12 minutes, and back to 24 °C before a forecast rush or as soon as Seating A runs short of tables.
- An earlier version of the rules also switched the unit off after 30 empty minutes. That saved more (9.3%) but left people in a warm zone for a median of 35 person-minutes a day after it reopened. We dropped it. Those two figures are from the `results/energy-day.json` of commit `c4cb92b`, not from the current file.
- On none of the 30 days did more customers walk out under the energy rules than with all units on.
- We set the power drawn per zone and mode by hand in `web/js/sim.js`. Trust the percentage more than the kWh.

## Still to measure for real

- A push alert on a phone over mobile data: seconds to arrive, seconds to **On it**. Replace the assumed 8 seconds and rerun.
- Tariff and grid emission factor, with sources, in `benefit/assumptions.csv`.
