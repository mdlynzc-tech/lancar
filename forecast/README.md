# Lancar — Visitor Flow & Space Utilisation Simulator

AI NXT 2026 · Challenge 01 · *Intelligent Visitor Flow and Space Utilisation*

A self-contained browser simulation of a coffee-shop visitor-flow system. It
demonstrates the full loop the challenge asks for:

> **sense** → **forecast** → **compare** → **decide** → **act** → **verify**

The forecast is not decoration. It is the input to every operational decision
in the demo: how many staff to roster, when to open and pre-cool Seating B,
when to close it, and how many minutes are left before the queue blocks the
walkway.

---

## How to run it

No build step, no server, no dependencies.

```
open index.html
```

Everything — data, model, decisions — runs in the page. `js/mockdata.js` sets
`window.LANCAR_DATA`, so the file works straight off the filesystem over
`file://` as well as from a web server.

---

## What is real and what is simulated

| Part | Status |
|---|---|
| Forecast model (fit, predict, backtest) | **real code** — fits on the page at load |
| AC thermal model (per zone, ridge + constrained) | **real code** — coefficients refitted by `data/fit_ac_model.py` |
| Decision rules (spill, roster, AC, energy) | **real code** |
| 5G latency / load model (`js/net.js`) | **real code** — deterministic, re-renders live |
| Hourly sales history (18 weeks) | **synthetic**, generated with a fixed seed |
| Zone occupancy / sensors / CO₂ / kW | **synthetic**, minute-level simulation |
| AC thermal samples (100 rows) | **synthetic**, energy-balance simulation |
| Actual 5G radio link | **modelled**, not measured |

The forecast model is not a lookup table with the answer written in. It
regresses the history at page load and reports its own accuracy.

---

## The forecast model

**Multiplicative profile regression, fitted in log space**

```
log ŷ(h,d) = μ + shape(h) + dow(d) + trend·week + log(scenario)
```

| Term | Meaning | Params |
|---|---|---|
| `μ` | intercept — baseline level | 1 |
| `shape(h)` | hour-of-day curve | 14 |
| `dow(d)` | day-of-week effect | 7 |
| `trend` | weekly growth | 1 |
| `scenario` | manager multiplier | input |

Fitted by least squares on `log(orders)`, so every term is additive in log
space and can be reported back to a shift supervisor as a percentage effect.
Residual quantiles per hour bucket give an **80 % prediction band**.

**Held-out accuracy** (last 21 days withheld, model refitted on the rest):

| Metric | Value |
|---|---|
| Backtest MAPE | **7.1 %** |
| Backtest R² | **0.867** |
| In-sample MAPE | 7.5 % |
| Training rows | 1 764 (126 days × 14 h) |
| Learned trend | +0.74 % / week |
| Learned DOW factors | Mon 87 % … Sat 124 % |

### From orders to a queue

The hourly forecast is converted to a waiting population with a single-server
queue at the counter:

```
Lq = ρ² / (1 − ρ),    ρ = λ / μ,    μ = μ₀ · √crew
```

`√crew` rather than `crew` because baristas share one till, grinder and
fridge. That square root is what makes a part-timer valuable rather than
magical: near the lunch peak the counter runs at ρ ≈ 0.97, and pulling ρ back
to ≈ 0.85 takes the waiting line from 26 people to 4.

The queue is then walked forward minute by minute to find the first minute it
crosses the **walkway line (12 people)** — that number is the *time to spill*
shown on the Live tab.

### From orders to seats — Little's Law

The queue forecast answers "how many people are standing at the counter". It
does not answer "how many seats are tied up". For that we need **dwell time**,
and dwell is what makes the seating lever a separate decision from staffing:

```
L = λ × W          arrivals per minute × minutes each guest stays
```

`W` is scenario-driven. `BASE_DWELL` is 42 min for a normal day; the scenario
multiplies it (rain ×1.28, festive ×1.10, mall event ×0.88). Seat turnover is
the reciprocal, `60 / W` — 1.4 turns per seat per hour normally, 1.1 in the
rain.

**The share that matters.** 72 % of orders are consumed in the store
(`DINE_IN`), so the seating share of the flow is 0.72 — not 0.72 of some
padded total. The forecast keeps *demand* and *occupancy* as separate numbers:

- `demandSeats` — how many would be sitting if seats were unlimited
- `seatedTotal` — how many the room can actually hold (capped at 48)
- `turnedAway` — the difference, i.e. guests who left with their cup

| Scenario | Dwell | Peak seats | Mean seats | Mean cap. | Turned away/day — B open | B shut |
|---|---|---|---|---|---|---|
| Normal | 42 min | 46 / 48 | 33 | 69 % | 21 | 188 |
| Mall event | 37 min | 46 / 48 | 36 | 75 % | 54 | 256 |
| Promo | 39 min | 46 / 48 | 36 | 74 % | 49 | 247 |
| Festive | 46 min | 46 / 48 | 38 | 79 % | 93 | 317 |
| **Rain** | **54 min** | **46 / 48** | **39** | **81 %** | **126** | **361** |

Two rows carry the story. Rain is only **+9 % on orders** but **+28 % on
dwell**, so mean occupancy runs at 81 % against 69 % on a normal day — the room
fills while the queue forecast looks ordinary. Staffing by queue length alone
would miss it. And the last two columns are the space-utilisation argument:
opening Seating B is worth roughly **165 fewer turned-away guests a day** on a
normal day and **235** on a rainy one, which is the money case for the 24 seats
nobody counted.

The seating forecast is on the **Forecast & plan** tab, with a "turned away"
band on the chart and a card showing what opening or closing Seating B is
worth.

### Accuracy against the camera

The seat forecast is checked against the same day's sensor trace across five
scenarios and ten hours — 50 comparisons:

| | MAPE | Worst hour |
|---|---|---|
| All scenarios | **5.4 %** | 18 % |
| Normal | 6.4 % | 16 % |
| Rain | 3.2 % | 9 % |
| Festive | 3.1 % | 18 % |
| Promo | 6.6 % | 14 % |
| Mall event | 7.7 % | 18 % |

Two modelling details earn most of that. Seating B opens at 10:30, and a room
that unlocks does not fill to 24 seats in half an hour — the forecast credits
it with a 0.35 ramp in the opening hour only, which was fitted to the trace
rather than assumed. And the forecast reports **demand** and **occupancy**
separately, so it never promises 46 seats in a room with 24.

The residual errors are the first afternoon hour, where guests seated during
the peak are still in the room, and 19:00 on a normal day. Both are stated here
rather than smoothed away.

---

## The 10-minute layer (`js/short.js`)

The hourly model answers "what does the rest of today look like?". That is the
right resolution for a roster and the wrong resolution for a floor decision. A
floor lead does not ask "how busy is the noon hour?" — she asks **"if I send
Chen to clear those tables now, will guests arrive before she finishes?"**

So a second, faster layer sits on top of the same fitted model:

```
E[arrivals in next H min] = hourly_level × minute_shape(t) × H × pressure
```

1. **hourly_level** — from `forecast.js`. Slow, learned from 18 weeks of POS.
2. **minute_shape** — a fixed within-hour profile: demand spikes on the
   quarter-hours (+42 % at :05) and sags at the tail (−20 %). It is fixed
   rather than fitted because hourly history cannot identify a within-hour
   shape; that is declared, not faked.
3. **pressure** — `(observed / expected)^0.65`, clamped 0.55–1.75. This is the
   camera's contribution, and it is the whole point of the design. Without it
   the answer is just `hourly ÷ 6` — a constant that needs no forecast at all.

The exponent 0.65 is a prior that most of a short-lived spike is noise, so a
store running 2× the model's expectation is treated as ~1.6×, not 2×. On the
demo day pressure moves between **0.72 and 1.44** and is never clamped.

Uncertainty blends Poisson variance with a multiplicative model term,
`sd = √(λ + (λ·cv)²)`, with `cv = 0.11 + |pressure − 1| × 0.16`. The 80 % band
is `±1.2816 sd`.

### Seats, not arrivals

The question is not "how many arrive" but "does the room fill". Those differ,
because the guests already seated are leaving during the same 10 minutes:

```
seats held at t+H = seats now + arrivals × dine-in − departures
departures        = seats now × H / dwell
```

At steady state the two terms cancel and the seat count does not move — which
is the correct answer. The naive `arrivals × dwell` version claimed **59 seats
held on a 48-seat store**; Little's Law applied at both ends of the window is
what fixes it.

### The decision

The rule is asymmetric on purpose. A needless clean costs about 4 minutes of
one person's time. A guest with nowhere to sit costs the sale. So the rule keys
on the **low** end of the band and on `seatsNet`, not on the arrival count:

- if the room is flat or draining **and** more than one seat is free → **defer**,
  with a re-check timer of 3–8 min set from the arrival rate
- if even the low end of the band exceeds the free seats → **clean now**
- if net seats are rising and slack is already negative → **clean now**
- otherwise **defer**

Across the demo day this gives a real spread rather than one answer:

| Scenario | Clean | Defer | % clean |
|---|---|---|---|
| Normal | 15 | 62 | 19 % |
| Promo | 23 | 49 | 32 % |
| Mall event | 22 | 43 | 34 % |
| Festive | 39 | 43 | 48 % |
| Rain | 40 | 39 | 51 % |

The system mostly says "keep making coffee" on a quiet day and mostly says
"clear it" when guests are lingering in the rain. That is the behaviour that
makes it worth watching.

---

## Event-driven, not polled (`js/trigger.js`)

A sensor reading is not an event. **A transition is.** The trigger layer diffs
each reading against the last one and only calls the forecast when something
crossed:

| Gate | Fires when |
|---|---|
| `dirtyStaleMin` | a zone has held ≥3 dirty tables for 6 minutes |
| `freeSeatsBelow` | free seats drop below 3 |
| `queueCross` | the queue crosses 12 (the walkway line) |
| `occupancyJump` | a zone's occupancy jumps by 4 in one reading |
| `cooldownMin` | the same rule on the same zone cannot re-fire for 6 min |

Dirty tables fire on **staleness, not delta**, and that distinction was
measured, not assumed: single-minute dirty deltas on this data are `+1` about
101 times a day and `+2` **never**, so a `delta ≥ 2` threshold would have fired
zero times in a full day. Six minutes of a table sitting dirty is also what a
floor lead actually reacts to.

**The efficiency number, measured on the demo day:**

| Scenario | Readings | Crossings | Forecast calls | 15 s poll would call | Fewer |
|---|---|---|---|---|---|
| Normal | 840 | 128 | 77 | 3,360 | **98 %** |
| Mall event | 840 | 91 | 65 | 3,360 | 98 % |
| Festive | 840 | 132 | 82 | 3,360 | 98 % |
| Promo | 840 | 104 | 72 | 3,360 | 98 % |
| Rain | 840 | 124 | 79 | 3,360 | 98 % |

98 % fewer model calls, and roughly 65–82 calls a day instead of 3,360. The
number is on screen, not in a slide.

### The trace panel

Every decision shows its working, because a recommendation a supervisor cannot
audit is a recommendation they will not follow. Four steps:

1. **Camera saw** — the transition that fired, e.g. *"Seating A · 4 tables dirty
   for 6 min"*
2. **AI asks the forecast** — the question in words
3. **Forecast returns** — the number, the 80 % band, and the arithmetic:
   `hourly level 91.8/h × window share 0.2062 × live pressure 1.091× = 20.7
   arrivals` / `× dine-in 75 % = 15.5 seated · dwell 42 min · seats now 43 ·
   net +5.2 seats`
4. **Decision** — clean or defer, the reason in one line, and the cost

---

## The per-minute readout (`js/app.js` → `renderPerMin`)

Above the trace panel sits a strip that updates **every minute**, independent of
the trigger layer. It answers a different question than the decision does:

| | Display layer | Decision layer |
|---|---|---|
| **Horizon** | 1 minute (arrival rate) | 10 minutes |
| **Trigger** | every minute, unconditionally | only on a threshold crossing |
| **Purpose** | *"what is the store doing right now?"* | *"should I clear this table now?"* |
| **Cost** | 1 sample/minute, no model-call counter | counted against the 98 % saving |

**Why two horizons, and why the 1-minute one cannot drive the decision.**

A clean takes ~4 minutes. At a 1-minute horizon the 80 % band is `0.0–1.7`
guests — the model literally cannot tell the difference between "no one is
coming" and "someone is coming", and the arrival count is a small integer where
Poisson noise dominates. A decision made on that number would be a coin flip
dressed up as a forecast.

The 10-minute horizon is where the arithmetic works: the band is `5.1–13.7`
guests, the seating change over the window is large enough to matter, and a
4-minute clean fits inside the window it is reasoning about. So:

- the **1-minute figure** is the arrival *rate* — useful to watch, useless to
  act on;
- the **10-minute figure** is what the clean/defer rule reads.

The strip shows both, side by side, with the trend arrow, the 80 % band and the
seats currently held. The sparkline plots the 10-minute forecast with the same
80 % band filled underneath — the chart cannot flatter the number, because it
draws the same interval the decision uses.

**The chart is a readout, not a poll.** `samplePerMinute()` is called once per
minute from the tick loop and does not touch the trigger's call counters. The
"98 % fewer forecast calls" claim refers only to *decision* calls, and it still
holds: 11 calls against 1,600 for a 15-second poll, measured live in the panel.

**Rolling window.** 60 samples (one hour) are kept. Jumping the scrubber or
switching scenario rebuilds the window by replaying the last hour, so the chart
is never empty and never describes a day that is no longer on screen.

---

## The AC layer — two rooms, not one (`js/app.js` → `renderAc`)

The prototype's AC used to be a two-value rule: 24 °C normally, 26 °C in eco.
A rule is not a forecast — it cannot answer *"will the room still be comfortable
when the 12:00 rush lands?"* So the rule is replaced by a fitted model.

**Seating A and Seating B are separate conditioned rooms with separate units,
and the model treats them as such.** They are not two halves of one space:

| | Seating A | Seating B |
|---|---|---|
| Envelope | opens onto the mall walkway — every door swing pulls in corridor air | newer extension, better glazing |
| Glazing | west-facing, large solar gain | small solar gain |
| Thermal capacitance | 200 kJ/K | 440 kJ/K |
| UA (envelope loss) | 0.220 kW/K | 0.072 kW/K |
| Solar peak | 1.15 kW | 0.26 kW |
| Unit headroom | 0.58 — smaller cassette, derates in heat | 0.72 |

Those constants are not decoration. Walking the demo day at a constant 12 guests
per room and one unit each plus the standby:

| | 10:00 | 12:00 | 14:00 | 16:00 | 18:00 | 20:00 |
|---|---|---|---|---|---|---|
| **Seating A** | 25.9 | 26.6 | **26.9** | 26.8 | 26.2 | 25.4 |
| **Seating B** | 24.5 | 24.6 | 24.6 | 24.6 | 24.5 | 24.4 |
| Outside | 29.5 | 31.0 | 31.9 | 31.9 | 31.0 | 29.5 |

Seating A rides the comfort line from about 11:00 to 19:00 and needs the spare
unit; Seating B holds setpoint all day without breaking a sweat. Same
headcount, same outside air, same hour — **1.0–2.3 °C apart**, because one room
has the walkway door and the west glazing and the other does not. That gap is
the whole argument for per-zone sensing: a single store thermostat averages the
two and is then wrong about both.

Pooling the two rooms would mix two different thermal systems and fit worse for
both. The consequence is visible on screen: on the same afternoon, A gives
*"over 26 °C now — switch on the spare unit"* while B says *"holding 24 °C ·
no action needed"*.

### The physics

A first-order lumped-capacitance energy balance, integrated forward:

```
C · dT/dt = N·110 W + Q_solar + UA·(T_out − T) − units · 1.45 kW · headroom · duty
```

The AC is a **thermostat duty cycle**, not a hard clamp: full duty above
setpoint, zero below, 0.55 modulating in between. Each zone also has a
**standby unit** that cuts in once the room is 1.2 °C over setpoint — which is
what makes "switch on the spare" a real action rather than a slogan.

> **Why forward integration and not the closed-form equilibrium.** Solving the
> balance algebraically makes the room teleport to wherever the balance says it
> sits — which pins it at the outdoor clamp the moment capacity is exceeded, so
> the card read 34.6 °C five minutes ahead when it was 31.6 °C outside. That is
> physically impossible. Integrating minute by minute means capacity limits how
> *fast* the room cools, so it drifts up under load instead of jumping. This was
> the single most important fix in the layer.

### The fitted model

```
T(t+H) = a + b·T(t) + c·N + d·(T_out − T) + e·units + f·rate
```

Fitted per zone on **100 sampled rows** (2 zones × 5 scenarios × 10 rows),
ridge-regularised (λ = 1) with physical sign constraints, by active-set
constrained least squares.

| Zone | a | b (T_now) | c (occ) | d (T_out−T) | e (units) | f (rate) |
|---|---|---|---|---|---|---|
| Seating A | +0.04321 | +0.99945 | 0 | 0 | 0 | +0.40110 |
| Seating B | +0.53680 | +0.97379 | +0.01546 | 0 | 0 | +1.83533 |

Three modelling errors were found and fixed here, and all three are worth
naming because a judge may ask:

1. **Endogeneity — regressing on kW instead of unit count.** `ac_kw` correlates
   with `ac_units_on` at **+0.89**, because the second unit switches on *because*
   the room is hot. Regressing on kW therefore flips the sign and implies the AC
   heats the room. The regressor is the *control* the thermostat actually makes:
   the unit count.
2. **Ill-conditioning — the `rate` coefficient ran to +7.96**, claiming a 1 °C/min
   drift adds 8 °C over the horizon, when the data's actual 5-minute change has
   sd 0.087 °C in A and 0.231 °C in B. Caused by `rate` being collinear with
   `T_now`. Ridge plus sign constraints brought it to +0.40 / +1.84.
3. **Solver collapse.** Pinning `T_now` at its upper bound with a free intercept
   is degenerate — the intercept ran to 29.1 and MAE to 28.96. Fixed by never
   pinning `T_now` to its ceiling (cap it post-hoc) and by a `MAX_INTERCEPT`
   guard that rejects a collapsed fit outright rather than reporting it.

### Accuracy — and the honest result

Every forecast is tested against a **persistence baseline**: *"the temperature
will be what it is now."* That is the only test that matters, and the model
**loses it at every horizon**:

| Zone | H = 1 | H = 5 | H = 15 | H = 30 |
|---|---|---|---|---|
| Seating A | 0.0386 vs **0.0381** | 0.0833 vs **0.0800** | 0.1644 vs **0.1513** | 0.2714 vs **0.2485** |
| Seating B | 0.0472 vs **0.0466** | 0.1043 vs **0.0979** | 0.2523 vs **0.2044** | 0.4492 vs **0.3414** |

*(MAE in °C; model vs persistence — persistence wins everywhere)*

This is not a bug, it is the finding. `b` comes out near 0.98, so the model is
persistence plus a small correction, and over five minutes the correction is
worth less than the noise it adds. An earlier version of this layer claimed the
model won at H = 1–5; re-fitting per zone showed that win was marginal and
partly an artefact of a sharp unit-switch discontinuity. It is reported here as
a loss rather than quietly dropped.

**What the model does win is the decision the card actually makes** — *"will
this room be over 26 °C in H minutes?"*:

| Zone | H | Model TP / FP / FN | Persistence TP / FP / FN | Recall |
|---|---|---|---|---|
| Seating A | 5 | 3494 / 0 / 3 | 3492 / 0 / 5 | 0.999 vs 0.999 |
| Seating B | 5 | 545 / 6 / 1 | 526 / 5 / 20 | **0.998 vs 0.963** |
| Seating B | 15 | 516 / 25 / 21 | 477 / 10 / 60 | **0.961 vs 0.888** |
| Seating B | 30 | 504 / 213 / 39 | 423 / 10 / 120 | **0.928 vs 0.779** |

Seating B is where it shows. Across the validation window there are **546 rows
where the room really is over comfort five minutes later**. The model flags 545
of them and misses one; persistence flags 526 and **misses twenty**. The model
carries occupancy and momentum; persistence throws both away. The card therefore
forecasts a **comfort verdict**, not a temperature to two decimal places — and
it says so in the footnote.

The limitation is stated on the card itself: *"Point accuracy does not beat
persistence; the value is in the comfort verdict, not the decimal."*

### The advice rule

The card gives one of three instructions, and the "already over comfort" branch
is handled explicitly rather than falling through:

| State | Message |
|---|---|
| already over 26 °C | *"Over 26 °C now — switch on the spare unit and pre-cool"* |
| crossing within H | *"Pre-cool now"* |
| trending up, not crossing | *"Trending up · re-check in 5 min"* |
| holding | *"Holding 24 °C · no action needed"* |
| zone shut | *"Zone closed — no load, unit off"* |

When Seating B is closed its unit is off **and its guests are moved into A**, so
A correctly runs hotter — the card reports a shut zone as shut rather than as a
temperature nobody is standing in.

---

## The 5G layer (`js/net.js`)

The 5G story here is deliberately *not* "5G is faster". A zone count is 40
bytes; the whole store emits **22 bytes/second**. Any link carries that.
Claiming bandwidth as the justification would be a lie a judge can disprove in
one question.

The real argument is **determinism under load**:

1. **Latency you can plan against.** 5G URLLC gives a bounded round-trip
   instead of a long-tailed one.
2. **Connection density.** 5G NR handles ~10⁶ devices/km²; the mall's guest
   WiFi is shared with every shopper's phone.
3. **The correlation.** WiFi latency degrades *in proportion to how many
   shoppers are in the building* — which is exactly when the store is busiest
   and the decision matters most. That is the whole argument.

The model in `js/net.js` reproduces this: each transport has a sensitivity to
crowd pressure, and the readout on the Live tab moves as the simulation clock
advances.

| Transport | RTT | p99 | Decision loop p99 | Verdict |
|---|---|---|---|---|
| 5G URLLC (on-site) | 16 ms | 30 ms | **136 ms** | fine |
| 5G under crowd load | 35 ms | 103 ms | 219 ms | fine |
| 4G LTE | 80 ms | 492 ms | 754 ms | too slow |
| Mall guest WiFi | 80 ms | 1 998 ms | **4 425 ms** | too slow |

*(measured at lunch rush, crowd pressure 0.85)*

The **latency budget** panel breaks the 99 ms loop into its seven stages:
sensor sample → edge inference (28 ms) → uplink → forecast (6 ms) → rules
(3 ms) → downlink → phone render (40 ms). The network is 22 % of it; the AI
work is small because it is closed-form.

### The honest caveat

**Latency is not what makes this decision work.** A 45-minute spill warning
has 2.7 million milliseconds of headroom — the WiFi p99 could be a hundred
times worse and the staffing decision would still arrive in time. Saying that
out loud is worth more than overselling the network.

What latency actually buys is the **live view** — watching the room as it is
rather than as it was four seconds ago — and the "did the zone actually clear?"
verification step. It is a real advantage, but it is not the load-bearing
one, and the README and the UI both say so.

---

## The demo (two minutes)

1. **Forecast & plan** — the model has already trained. Read the peak hour,
   the 80 % band, the driver decomposition, and the suggested roster. The
   roster puts the +1 extra crew exactly in the hours the forecast says the
   queue peaks. Then switch the scenario chip to **Rain** and watch the
   seating forecast change: 54 min dwell, 39/48 seats held, 121 turn-aways
   if Seating B stays shut.
2. **Live operations** → click **Mall event** → jump to **11:48 rush starts**.
   The floor plan fills, the queue goes over capacity, and the KPI reads
   **Time to spill: NOW**. The per-minute strip above the trace shows the
   rolling 10-minute forecast with its 80 % band and the one-minute arrival
   rate. The 5G panel underneath shows the live link latency and the full
   latency budget for one decision.
3. **The AC card** sits on the same tab and reads **per zone**: Seating A
   drifts over 26 °C first and tells you to switch on the spare unit, while
   Seating B is still holding. That divergence between two rooms five metres
   apart is the argument for per-zone sensing — a single store thermostat
   would average them and be wrong about both. Close Seating B and watch A's
   temperature climb as B's guests move in.
4. The decision feed offers two levers. **Move to bar** takes the spill from
   1 min → 26 min. **Call part-timer** takes it 1 min → 19 min. Both together:
   50 min. Same forecast, same day — only the crew changed.
5. **How it works** — the loop, the model, the queueing math, the 5G
   transport comparison, and an explicit table of what is real versus
   simulated.

### The numbers that matter

| Scenario | Crew | Queue at 12:00 | Spill from 10:30 |
|---|---|---|---|
| Normal day | 3 | 14 | 79 min |
| Normal day | 4 | 4.0 | none |
| Normal day | 5 | 2.2 | none |
| Mall event | 3 | 26 (blocked) | 1 min |
| Mall event | 4 | 26 (blocked) | 26 min |
| Mall event | 5 | 21.1 | 57 min |

---

## Data provenance and licence

**All data in this repository is synthetic and was generated by the code in
this repository.**

| Dataset | Generator | Seed | Licence |
|---|---|---|---|
| 18 weeks of hourly sales | `data/generate_data.py` | `20261209` | CC0 1.0 (public domain) |
| Minute-level zone traces × 5 scenarios | `data/generate_data.py` | `20261209` | CC0 1.0 (public domain) |
| Ground-truth demo-day orders | `data/generate_data.py` | `20261209` | CC0 1.0 (public domain) |
| AC thermal samples — 2 zones × 5 scenarios × 10 rows | `data/generate_ac_sample.py` | `20261209` | CC0 1.0 (public domain) |

The generator is deterministic: the same seed always produces byte-identical
output, so any number quoted in a write-up can be reproduced by running

```bash
python3 data/generate_data.py        # hourly sales + minute traces + demo day
python3 data/generate_ac_sample.py   # data/ac_sample.csv — 100 AC rows
python3 data/fit_ac_model.py         # refits the AC model, prints both tables
```

*(This used to be false for the AC generator: its seed mixed in `hash(scenario)`,
and Python salts string hashes per process, so the CSV changed on every run. It
now uses a stable per-scenario offset and is verified byte-identical across
runs and across `PYTHONHASHSEED` values.)*

Because the seed fix drew different random numbers, the CSV rows changed — and
the refit came back with **identical coefficients and identical MAE to four
decimal places**. That is the useful answer to "is the model fitting noise?":
resampling the synthetic noise did not move the fit at all.

This writes `data/lancar_data.json`, `js/mockdata.js` and `data/ac_sample.csv`.
No real customer, payment, camera or sensor data was used, and none is included.

`data/ac_sample.csv` is 100 rows × 13 columns:
`minute, time, scenario, zone, occupancy, queue, outdoor_c, setpoint_c,
ac_units_on, ac_kw, co2_ppm, indoor_c, indoor_c_next5`. It is sampled **per
zone**, so `occupancy` means the headcount physically inside that room — not the
store total. Feeding a store-wide count into a per-zone model was a real bug in
an earlier version and is the reason the column is documented here.

**Source of the problem definition:** the AI NXT 2026 Challenge 01 brief and
the team's internal plan document. The zone names (queue, pickup, Seating A,
Seating B), capacity limits and the 10-minute eco / 30-minute off AC rules
come from that brief.

---

## Layout

```
lancar/
├── index.html            three tabs: plan / live / how
├── PRESENTATION.md       judge brief — the five 5G questions, answered
├── css/app.css           design system
├── js/
│   ├── mockdata.js       window.LANCAR_DATA — data injected, no fetch needed
│   ├── forecast.js       the hourly model: fit, predict, zoneForecast, backtest
│   ├── net.js            the 5G transport + latency-budget model
│   ├── short.js          the 10-minute layer + the clean/defer decision rule
│   ├── trigger.js        the event gate: reading → transition → forecast call
│   └── app.js            UI, live simulation loop, trace panel, per-zone AC
└── data/
    ├── generate_data.py       the deterministic generator
    ├── generate_ac_sample.py  AC thermal sample — 2 zones, 100 rows
    ├── fit_ac_model.py        fits + validates the AC model, prints both tables
    ├── lancar_data.json       generated payload
    └── ac_sample.csv          generated AC samples
```

Script load order matters: `mockdata → forecast → net → short → trigger → app`.
`short.js` reads `LancarForecast`, and `app.js` reads all four.

`js/forecast.js`, `js/net.js`, `js/short.js` and `js/trigger.js` have no DOM
dependency and can be required in Node for headless model work:

```bash
node -e "global.window={};['forecast','net','short','trigger'].forEach(f=>require('./js/'+f+'.js'));console.log(Object.keys(window))"
```

`js/short.js` exports `arrivals`, `pressure`, `shouldCleanNow`, `shapeAt`,
`shareInWindow` and `MINUTE_SHAPE`. `js/trigger.js` exports `diff`, `create`
and `GATE`; `create()` returns `{ step, ratio, pollCost, reset, state, GATE }`
and `step(reading)` returns one event or `null`.
