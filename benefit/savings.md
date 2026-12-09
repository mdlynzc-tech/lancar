# Lancar — benefit for one café

**Every figure on this page is an estimate from simulation** (30 simulated rush mornings, medians), combined with the sourced assumptions in `assumptions.csv`. Nothing here is measured in a real café yet.

> **Read this before quoting any money figure.** "Spend at risk" counts customers lost. **Nearly all of them paid for a drink and then left after 8 minutes because there was no seat**; the rest would not join a queue of 14 or more. The money of those who paid was already in the till that day, so this is **not lost same-day revenue** — it is **repeat-visit risk**, the value of the visit you may not get next time. Same-day drinks served barely moved: 147.5 with the same crew, 147.5 with a stricter crew, 147 with Lancar. Lancar does not sell more coffees on the day; it stops people from leaving angry.

## a) Customers kept seated, and the spend at risk

| Measure | Formula | Low | Likely | High | Unit |  
|---|---|---|---:|---:|---:|---|  
| Customers lost per rush morning — same crew, no Lancar | simulation median | 22 | 22 | 22 | customers |  
| Customers lost per rush morning — stricter crew routine | simulation median | 7 | 7 | 7 | customers |  
| Customers lost per rush morning — with Lancar | simulation median | 5 | 5 | 5 | customers |  
| **Customers kept seated per rush morning vs same crew** | left(same crew) − left(Lancar) | 17 | 17 | 17 | customers |  
| **Customers kept seated per rush morning vs stricter crew** | left(stricter crew) − left(Lancar) | 2 | 2 | 2 | customers |  
| Customers kept seated per year vs same crew | per rush morning × rush_days_year | 4,250 | 5,100 | 5,780 | customers |  
| Customers kept seated per year vs stricter crew | per rush morning × rush_days_year | 500 | 600 | 680 | customers |  
| **Spend at risk per rush morning vs same crew** | customers kept seated × avg_ticket_rm | RM255.00 | **RM374.00** | RM510.00 | RM (at risk) |  
| **Spend at risk per rush morning vs stricter crew** | customers kept seated × avg_ticket_rm | RM30.00 | **RM44.00** | RM60.00 | RM (at risk) |  
| **Spend at risk per year vs same crew** | per rush morning × rush_days_year | RM63,750 | **RM112,200** | RM173,400 | RM/year (at risk) |  
| **Spend at risk per year vs stricter crew** | per rush morning × rush_days_year | RM7,500 | **RM13,200** | RM20,400 | RM/year (at risk) |

**Which baseline is fair?** The stricter-crew one. 22 is what happens with the crew you have today; 7 is what a good manager gets by running a tighter routine with the *same four people* and no software. Against a competent manager, Lancar keeps **2 customers per rush morning seated — 600 a year, RM13,200 of spend at risk**. The 17-customer figure is the size of the problem Lancar removes if nobody changes the routine, and it is the right number for a café still running the baseline. Quote both, and lead with the stricter-crew one if you want to be believed.

Spend at risk and the electricity saving are **not added together**. One is gross customer spend that may not come back, the other is a cost that disappears — summing them would imply a profit that does not exist.

## b) Customer experience (simulation medians)

| Metric                                           | Same crew | Stricter crew |  Lancar |
| ------------------------------------------------ | --------: | ------------: | ------: |
| Customers lost                                   |        22 |             7 |       5 |
| Table-minutes left dirty                         |       624 |           447 |     343 |
| Person-minutes standing with a drink and no seat |       191 |           120 |      80 |
| Wait to order (minutes)                          |      2.25 |          2.25 | **3.4** |

The experience numbers move the same way as the walkouts: fewer dirty table-minutes and fewer person-minutes standing, because tables turn over faster. **Lancar's cost is on the last row** — about a minute longer to order, because the counter pauses while the till person is sent to clear tables.
## c) Energy, money and CO2

> **Measured with the earlier stand-in rule that switched the empty zone off; the live energy engine only eases empty zones to 26 °C, so these figures will be re-measured and are not quoted.**

| Measure | Formula | Low | Likely | High | Unit |  
|---|---|---|---:|---:|---:|---|  
| Energy saved per day | simulation median (range 3.03 to 5.0) | 3.03 | **3.95** | 5.00 | kWh/day |  
| Energy saved per year | per day × operating_days_year | 1,060.5 | **1,402.3** | 1,800.0 | kWh/year |  
| Electricity cost avoided per year | kWh saved × tnb_tariff_commercial | RM505.65 | **RM710.66** | RM966.24 | RM/year |  
| CO2e avoided per year | kWh saved × grid_emission_factor | 785 | **1,038** | 1,332 | kg CO2e/year |

The energy saving comes straight from the simulation: 84.0 kWh/day with every unit on at 24 °C versus 80.1 kWh/day with Lancar closing the empty zone, a median of 3.95 kWh/day. `split_ac_kw` was **not** used to derive this — it only appears in the cross-checks below. The grid factor is held at **0.740 kg CO2e/kWh** in all three cases (the Energy Commission's 2024 Peninsular figure), so the CO2 range tracks the energy range only.

## d) Scale — 100 outlets

> **Measured with the earlier stand-in rule that switched the empty zone off; the live energy engine only eases empty zones to 26 °C, so these figures will be re-measured and are not quoted.**

| Measure                  |      Low |       Likely |     High | Unit             |
| ------------------------ | -------: | -----------: | -------: | ---------------- |
| Electricity saved        |  106,050 |  **140,225** |  180,000 | kWh/year         |
| Electricity cost avoided | RM50,565 | **RM71,066** | RM96,624 | RM/year          |
| CO2e avoided             |     78.5 |    **103.8** |    133.2 | tonnes CO2e/year |

Straight multiplication of the per-café numbers, with no economies of scale or volume discount assumed.

## e) The line for a judge

> **In a rush, Lancar cuts customers lost from 22 to 5 (a strict routine gets 7).**

## Cross-checks (not used in any number above)

| Check                                             |                 Value | What it tells us                                                              |
| ------------------------------------------------- | --------------------: | ----------------------------------------------------------------------------- |
| Energy saving as share of the 84 kWh/day base     |                  4.7% | A modest, plausible share — not an implausible 30% claim                      |
| Hours of one 0.8 kW unit that 3.95 kWh represents |             4.9 hours | Consistent with closing one zone for a few hours a day, not all day           |
| Drinks served per rush morning                    |   147.5 / 147.5 / 147 | Confirms the gain is in seating customers, not selling more drinks on the day |

## Files

- `savings.xlsx` — live model. `Assumptions` sheet holds every input with low / likely / high; `Savings` sheet recalculates from it, including the judge line. Change a ticket size or a rush-day count and everything updates.
- `assumptions.csv` — the sourced inputs and their provenance.
