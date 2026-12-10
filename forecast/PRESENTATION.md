# Lancar — Hackathon Presentation Brief
### AI NXT 2026 · Challenge 01: Intelligent Visitor Flow and Space Utilisation

**One line for the judges:** Lancar turns a café's existing cameras and sensors into a forecast that tells the floor lead *what to do next* — and it only asks the model when something actually changes.

---

## The 30-second opening (say this first)

> "Every café has cameras. Almost none of them use what those cameras see.
> We built a system that watches the room, forecasts the next ten minutes, and tells the floor lead one thing: **should I clear this table now, or keep making coffee?**
> And it does that with 98% fewer model calls than a naive polling system — because a sensor reading isn't an event. A *change* is."

That framing wins because it is specific, it has a number, and it names a decision a judge can picture.

---

## Q1 — What real problem are you solving?

**The challenge:** *How might we use AI and 5G to generate actionable insights from visitor movement and activity patterns, improving customer flow, space utilisation and operational response?*

**The problem in one sentence:** The data already exists — the camera sees the dirty tables, the queue, the empty seats — but nobody turns it into a decision the staff can act on *in time*.

**Three specific failures we found in the brief's scenario:**

| Failure | What it costs |
|---|---|
| Staff react to what they *see*, not what is *coming* | Queue hits the walkway before anyone calls for help |
| Seating B stays shut on a rainy day | 121 turn-aways in one afternoon |
| The AC is a two-value rule (24 °C / 26 °C) | Room is already 27 °C when the rush lands |

**The insight that makes this a data-science problem, not a dashboard:** a reading is not an event. The camera emits 840 readings a day per zone; only ~100–130 of those are *transitions* worth acting on. Everything else is noise.

---

## Q2 — What can we build now that was hard before?

**The core claim, and it is a real one:** a decision loop that runs *inside* the time the decision is still useful.

The loop, end to end, is **136 ms** on 5G URLLC:

```
camera sample → edge inference (28 ms) → uplink → forecast (6 ms)
→ rules (3 ms) → downlink → phone render (40 ms) = 136 ms p99
```

**Three things that were genuinely hard before:**

1. **Per-zone forecasting at minute resolution.** The prototype fits a multiplicative profile regression in log space on the page load — **MAPE 7.1%, R² 0.867** on held-out data (last 21 days withheld). Not a lookup table.

2. **The event gate.** We diff every reading against the last one and only call the forecast on a crossing:

| Scenario | Readings | Crossings | Forecast calls | 15 s poll would call | Fewer |
|---|---|---|---|---|---|
| Normal | 840 | 128 | 77 | 3,360 | **98%** |
| Mall event | 840 | 91 | 65 | 3,360 | 98% |
| Festive | 840 | 132 | 82 | 3,360 | 98% |

**65–82 calls a day instead of 3,360.** That is what makes it affordable to run per zone, per store.

3. **Two horizons, deliberately.** The 1-minute figure is an *arrival rate* to watch. The 10-minute figure is the *number to act on*. A table takes ~4 minutes to clear, so at a 1-minute horizon the 80% band is 0.0–1.7 guests — Poisson noise dominates, and a 1-minute window can never justify sending someone to clean.

**This is the slide that shows you are a data scientist and not a UI builder.** Most teams will show a dashboard. You show that you know which horizon the decision actually lives at.

---

## Q3 — How does it improve people's lives and business operations?

**For the customer (the part judges remember):**

| Before | After |
|---|---|
| Queue spills into the walkway | Spill predicted 45 min ahead, extra crew called |
| Nowhere to sit on a rainy day | Seating B opened before the rush, 121 turn-aways avoided |
| Room uncomfortable at 12:30 | AC pre-cools when the forecast says the room will cross 26 °C |

**For the business — the measured numbers:**

| Scenario | Crew | Queue at 12:00 | Spill from 10:30 |
|---|---|---|---|
| Normal day | 3 | 14 | 79 min |
| Normal day | 4 | 4.0 | **none** |
| Mall event | 3 | 26 (blocked) | 1 min |
| Mall event | 5 | 21.1 | 57 min |

**Read that table out loud.** One extra person on a normal day removes the entire 79-minute spill. That is a rostering decision worth real money, and it came from a forecast, not a hunch.

**For the staff — the trace panel is the adoption argument.** Every recommendation shows its working in four steps:

1. **Camera saw** — "Seating A · 4 tables dirty for 6 min"
2. **AI asks the forecast** — the question in words
3. **Forecast returns** — the number, the 80% band, and the arithmetic: `91.8/h × 0.2062 × 1.091 = 20.7 arrivals → 15.5 seated → net +5.2 seats`
4. **Decision** — clean or defer, the reason, and the cost

> **A recommendation a supervisor cannot audit is a recommendation they will not follow.** Say this line. It lands.

---

## Q4 — How does this become a commercial operation?

**Be direct: this is a SaaS product with a hardware-light wedge.**

| Stage | What you sell | Who pays | Why they say yes |
|---|---|---|---|
| **1. Pilot** | One store, 4 zones, existing cameras | The café owner | Free — you need the ground truth |
| **2. Subscription** | Per-zone, per-month forecast + decision feed | Café / small chain | One avoided spill per day pays for it |
| **3. Platform** | Multi-site rollout, roster integration | Mall operator, F&B chain | Cross-store benchmarking |
| **4. Data network** | Anonymised footfall + dwell benchmarks | Landlords, retail analytics | They cannot get this from anyone else |

**The commercial wedge is the integration, not the model.** The forecast is 6 ms of the 136 ms loop. What is defensible is:
- The event gate (98% fewer calls → cheap to run at scale)
- The audit trail (staff trust it → it gets used)
- The per-zone thermal + occupancy model (nobody else bothers)

**Honest cost note for judges:** because the model is closed-form and runs in 6 ms, the marginal cost per store is close to zero. That is the business case.

**What we would need to prove next:** one real store, 4 weeks, measuring *actual* turn-aways avoided and *actual* staff hours saved. We have the simulator; we do not yet have the invoice.

---

## Q5 — Why does the solution need 5G?

**This is the question that sinks most teams. Here is the answer that does not.**

**First, what 5G is NOT for here — say this out loud, it buys enormous credibility:**

> "A zone count is 40 bytes. The whole store emits **22 bytes per second**. Any link carries that. If I told you we need 5G for bandwidth, you should disbelieve me — and you could disprove it in one question."

**The real argument is determinism under load:**

| Transport | RTT | p99 | Decision loop p99 | Verdict |
|---|---|---|---|---|
| 5G URLLC (on-site) | 16 ms | 30 ms | **136 ms** | fine |
| 5G under crowd load | 35 ms | 103 ms | 219 ms | fine |
| 4G LTE | 80 ms | 492 ms | 754 ms | too slow |
| Mall guest WiFi | 80 ms | **1 998 ms** | **4 425 ms** | too slow |

**The correlation is the whole argument:** WiFi latency degrades *in proportion to how many shoppers are in the building* — which is exactly when the store is busiest and the decision matters most. The peak of the crowd curve is the trough of the network.

**And then the caveat that makes you trustworthy:**

> "Latency is **not** what makes the staffing decision work. A 45-minute spill warning has 2.7 million milliseconds of headroom — the WiFi p99 could be a hundred times worse and the roster would still arrive in time.
> What 5G actually buys us is the **live view** — watching the room as it is, not as it was four seconds ago — and the 'did the zone actually clear?' verification step. It is a real advantage. It is not the load-bearing one, and our README and our UI both say so."

**Why this wins:** judges are trained to catch 5G hand-waving. Conceding the weakness and then naming the *actual* benefit is far stronger than overclaiming. You will be the only team that does it.

---

## The AC card — your "we actually modelled it" moment

If a judge asks "is any of this real, or is it all mock data?" — go here.

**The honest finding, which is your strongest technical credential:**

The AC model is a lumped-capacitance energy balance:

```
C · dT/dt = Q_occupants + Q_solar + Q_envelope − Q_cooling
```

Fitted per zone on 100 sampled rows. And then:

| Horizon | Model MAE | Persistence MAE | Verdict |
|---|---|---|---|
| 5 min | 0.083 °C | 0.080 °C | **persistence wins** |

> "On the raw temperature number, **our model does not beat 'it will be what it is now.'** We report that. What it does beat persistence on is the *decision*: 'will this room be over 26 °C in five minutes?' — because it carries occupancy and momentum, which persistence throws away. In Seating B it cuts missed over-temperature calls from 20 to 1."

**Two modelling errors we caught and fixed — mention these if you have time:**

1. **Endogeneity:** `ac_kw` correlates with `ac_units_on` at **+0.977**, because the second unit switches on *because* the room is hot. Regressing on kW flips the sign and implies AC heats the room. We regressed on the *control* instead.
2. **Ill-conditioning:** `rate` correlates +0.60 with `T_now`, so plain OLS returned a coefficient of +8 — claiming a 1 °C/min drift adds 8 °C. We added ridge + physical sign constraints.

**Why this matters for scoring:** every other team will show a model with a good R². You are showing the model you *rejected*, and why. That is what a data scientist actually does.

---

## The live demo — two minutes, in this order

1. **Forecast & plan** — read the peak hour, the 80% band, the roster suggestion. Then switch to **Rain** and watch the seating forecast change: 54 min dwell, 39/48 seats held, **121 turn-aways** if B stays shut.
2. **Live operations** → click **Mall event** → jump to **11:48 rush starts**. Floor plan fills, queue goes over capacity, KPI reads **Time to spill: NOW**.
3. **The two levers.** Move to bar: spill 1 min → 26 min. Call part-timer: 1 min → 19 min. Both: **50 min**. *Same forecast, same day — only the crew changed.*
4. **The AC card** — point at Seating A vs Seating B diverging, and read the honest limitation footnote.
5. **How it works** — the real-vs-simulated table. Say: *"every number here is synthetic, generated by code in the repo with a fixed seed, so you can reproduce it."*

---

## Likely judge questions and your answers

**"Is this just a dashboard?"**
> No. The dashboard is the last 40 ms of a 136 ms loop. The work is the event gate and the horizon choice.

**"Your data is fake."**
> Yes, and we say so in the UI and the README. It is synthetic but not arbitrary — it is generated from an energy balance and a queueing model, with a fixed seed, so every number is reproducible. The model code is real; only the inputs are simulated.

**"Why not just poll every 15 seconds?"**
> 3,360 calls a day vs 77. The gate costs nothing in accuracy and saves 98% of the compute.

**"What is the hardest part you did not solve?"**
> The AC point forecast does not beat persistence. We report it rather than hide it. The decision-level forecast does beat it, and that is the one that matters.

**"What would you do with 3 more months?"**
> One real store, four weeks, measuring actual turn-aways avoided. The simulator is the argument; the invoice is the proof.

---

## The closing line

> "We are not claiming 5G makes this possible. We are claiming that a decision loop that runs inside the window where the decision still matters — 136 milliseconds, 98% fewer model calls, and a recommendation the staff can audit — is what turns a camera into an operating system for a room."

---

## Cheat sheet — every number on one card

| Figure | Value | Where it comes from |
|---|---|---|
| Forecast MAPE (held-out) | **7.1%** | Last 21 days withheld |
| Forecast R² | **0.867** | Same backtest |
| Seat forecast MAPE | **5.4%** | 50 comparisons vs camera |
| Model calls saved | **98%** | 77 vs 3,360/day |
| Decision loop p99 (5G) | **136 ms** | 7-stage budget |
| Decision loop p99 (WiFi) | **4 425 ms** | Crowd pressure 0.85 |
| Spill removed, 1 extra crew | **79 min → none** | Normal day |
| Turn-aways avoided (rain) | **121** | Seating B opened |
| AC horizon validity | **5 min** | Beats persistence on decision only |
| Training rows | **1 764** | 126 days × 14 h |
| Learned trend | **+0.74% / week** | Fitted |
| Store data rate | **22 bytes/s** | Why 5G is not about bandwidth |
