# How the numbers were measured

Draft by Muaz. Everything here is **simulated**. No real shop, crew or air-conditioning unit was measured. The forecast and the energy rules are stand-ins until their owners' versions land; rerun both scripts when they do.

## The two files

| File | Made by | What it holds |
|---|---|---|
| `before-after.json` | `node web/tests/run-before-after.js` | Crew alerts and the roster plan, with and without Lancar |
| `energy-day.json` | `node web/tests/run-energy-day.js` | Air-conditioning energy over one full day |

Both scripts are deterministic: the same seed gives the same customers, so the only difference between two arms is what Lancar does.

## Method

- 30 seeded runs. One seed is one fixed list of customers.
- Arrivals follow the stand-in forecast for a normal Wednesday. The public sales data behind it peaks in the **morning (08:00 to 10:00)**, not at lunch, so the runs cover 07:30 to 10:30.
- "Rush" multiplies arrivals from 08:10. The size of the rush is chosen by hand.
- Four arms on the same customers: without Lancar, live alerts only, roster plan only (one extra part-timer), both.
- Sending someone to clear tables takes them off the bar or the floor for as long as it takes. The alert is not free.
- The crew member taps **On it** 8 seconds after the alert. This is assumed until we time it on a real phone.

## What to quote: rush, 07:30 to 10:30, median of 30 runs

Quote the `rush/table_rounds` block. It assumes a crew that already walks the tables every 10 minutes.

| | Without Lancar | Live alerts | Alerts + roster plan |
|---|---|---|---|
| Customers who gave up waiting for a table | 3 | 1 | 1 |
| Runs out of 30 where this got better | | 24 (worse in 1) | 24 (worse in 0) |
| Table-minutes spent dirty | 443 | 353 | 334 |
| Average wait for a drink, minutes | 2.4 | 2.5 | 2.3 |

- Walk-outs and "better in N of 30 runs" are the solid numbers.
- Standing time moves a lot from run to run (a 2-second change in timing shifts the median by about 5 person-minutes). Do not quote the bare median.
- The alert costs the bar about 0.1 minute per drink when nobody extra is rostered. Say so.
- The roster plan alone does little for tables (walk-outs 3 to 2). Its value is keeping the drink wait flat while alerts pull someone off the bar.

## What not to quote

- **`no_rounds` blocks.** They assume a crew that never checks the tables on its own (walk-outs 53.5 to 1). That is an upper bound for sensitivity, not a result.
- **`link_what_if` as a speed claim.** On the assumed "shared Wi-Fi" link the first alert goes out about 94 seconds later (median). The effect on walk-outs is nil and on standing time is inside the noise. The case for 5G here is a link that belongs to the shop and needs no cabling, not raw speed.
- **Any ringgit or CO₂ figure.** `benefit/assumptions.csv` has no sourced tariff or grid factor yet.

## Energy: one full day, 06:00 to 21:00, median of 30 runs

| | Every unit on at 24 °C | Lancar deciding by zone |
|---|---|---|
| Air-conditioning energy, kWh | 84.0 | 76.2 |
| Saved | | 7.8 kWh, 9.3% (range 5.7% to 11.6%) |
| Hours Seating B was closed | 0 | 7.1 |
| Customers who gave up (total over 30 runs) | 48 | 53 |
| Person-minutes in a zone above 26 °C | 0 | 35 |

- The saving comes from closing Seating B when it is empty and no rush is forecast.
- It is not free: in 3 of 30 runs Lancar had more walk-outs, and a reopened zone is warm for a few minutes. Show the cost next to the saving.
- The power drawn per zone and mode is set by hand in `web/js/sim.js`. It is not from a real unit, so the percentage is more trustworthy than the kWh.

## Still to measure for real

- Push alert on a phone over mobile data: seconds to arrive, seconds to **On it**. Replace the assumed 8 seconds and rerun.
- Tariff and grid emission factor, with sources, in `benefit/assumptions.csv`.
