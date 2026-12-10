#!/usr/bin/env python3
"""
Lancar — synthetic visitor-flow data generator.

Generates a coffee-shop hourly dataset (sales / footfall history), a per-zone
minute-level occupancy trace for the live simulation day, and a scenario
multiplier table.

Writes JSON into ./data so the HTML simulator can load it with a plain fetch
(also mirrored into js/mockdata.js as a fallback for file:// use).

Deterministic: fixed seed -> same numbers every run.
"""

import json
import math
import random
from datetime import date, timedelta
from pathlib import Path

SEED = 20261209
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data"
OUT.mkdir(parents=True, exist_ok=True)

OPEN_HOUR, CLOSE_HOUR = 8, 22          # 08:00 - 22:00
HOURS = list(range(OPEN_HOUR, CLOSE_HOUR))
ZONES = ["queue", "pickup", "seatA", "seatB"]

# ---------------------------------------------------------------- shape model
# Base demand shape by hour (orders/hour before day-of-week scaling).
BASE_SHAPE = {
    8: 0.30, 9: 0.52, 10: 0.62, 11: 0.86, 12: 1.00, 13: 0.94, 14: 0.68,
    15: 0.60, 16: 0.63, 17: 0.72, 18: 0.84, 19: 0.88, 20: 0.66, 21: 0.38,
}
BASE_LEVEL = 92.0                       # orders/hour at the 12:00 peak on a normal day

# day-of-week multipliers (Mon..Sun) - weekend mall traffic, Monday quiet
DOW_MULT = {0: 0.86, 1: 0.92, 2: 0.95, 3: 0.98, 4: 1.10, 5: 1.24, 6: 1.12}

# weekly uplift drift (promotions, season build-up) applied per week index
def trend(week_idx: int) -> float:
    return 1.0 + 0.012 * week_idx + 0.02 * math.sin(week_idx / 3.0)


# Average minutes a guest holds a seat (order, sit, drink, phone, leave).
# This MUST match BASE_DWELL in js/forecast.js — the trace generator and the
# seating forecast have to agree, or the camera shows 16/24 seats occupied
# while the model claims 23/24 held.
BASE_DWELL_MIN = 42.0

# Share of handed-over drinks consumed in the store rather than taken away.
# Must match DINE_IN in js/forecast.js.
DINE_IN = 0.72

# Share of departing guests who leave a dirty cup/tray behind.
DIRTY_RATE = 0.40

# Ceiling on dirty tables per zone — there are only 6 tables in A and 6 in B,
# so more than that is not physically meaningful.
DIRTY_MAX = {"seatA": 6, "seatB": 6}

SCENARIOS = {
    "normal":      {"label": "Normal day",       "orders": 1.00, "dwell": 1.00, "arrival_spread": 1.00},
    "mall_event":  {"label": "Mall event",       "orders": 1.32, "dwell": 0.88, "arrival_spread": 1.15},
    "festive":     {"label": "Festive season",   "orders": 1.18, "dwell": 1.10, "arrival_spread": 0.95},
    "promo":       {"label": "Promo (2-for-1)",  "orders": 1.24, "dwell": 0.92, "arrival_spread": 1.05},
    "rain":        {"label": "Rain",             "orders": 1.09, "dwell": 1.28, "arrival_spread": 0.85},
}


def poisson(lam: float, rng) -> int:
    """
    Draw a Poisson count without numpy (Knuth's method, fine for lam < 30).

    The minute-level trace needs integer arrivals. A smooth rate makes every
    zone sit at its mean all day, which is precisely the situation in which
    nobody ever needs to make a decision.
    """
    if lam <= 0:
        return 0
    if lam > 30:                        # normal approximation, keeps it fast
        return max(0, int(round(rng.gauss(lam, math.sqrt(lam)))))
    L = math.exp(-lam)
    k, p = 0, 1.0
    while True:
        k += 1
        p *= rng.random()
        if p <= L:
            return k - 1


def hourly_orders(d: date, week_idx: int, scenario: str = "normal", rng=None) -> dict:
    """Ground-truth orders per hour for a given day."""
    rng = rng or random.Random(hash((d.isoformat(), scenario)) & 0xFFFFFFFF)
    mult = DOW_MULT[d.weekday()] * trend(week_idx) * SCENARIOS[scenario]["orders"]
    out = {}
    for h in HOURS:
        mu = BASE_LEVEL * BASE_SHAPE[h] * mult
        noise = rng.gauss(0, 0.055 * mu)
        out[h] = max(0, round(mu + noise))
    return out


# ---------------------------------------------------------- history dataset
START = date(2026, 8, 3)               # Monday, ~18 weeks of history
N_DAYS = 126                            # 18 weeks


def build_history():
    rng = random.Random(SEED)
    rows = []
    for i in range(N_DAYS):
        d = START + timedelta(days=i)
        week_idx = i // 7
        # ~10% of days carry a real-world event that the model can't see directly
        r = rng.random()
        scenario = "normal"
        if r < 0.045:
            scenario = "mall_event"
        elif r < 0.085:
            scenario = "promo"
        elif r < 0.135:
            scenario = "rain"
        elif r < 0.165:
            scenario = "festive"
        orders = hourly_orders(d, week_idx, scenario, rng)
        for h in HOURS:
            rows.append({
                "date": d.isoformat(),
                "dow": d.weekday(),
                "hour": h,
                "orders": orders[h],
                "footfall": int(round(orders[h] * rng.uniform(1.28, 1.45))),
            })
    return rows


# ---------------------------------------------------- live day (demo trace)
DEMO_DAY = date(2026, 12, 9)            # Wednesday
DEMO_WEEK_IDX = (DEMO_DAY - START).days // 7


def zone_trace(scenario: str, seed: int = SEED, staff: int = 3, seat_b_open: bool = True):
    """
    Minute-level per-zone trace for the demo day, used by the live simulation.

    A tiny discrete-event queue: arrivals follow the hourly demand curve
    (clustered at :00-:15), the bar serves at a rate set by staff, and seated
    guests leave after a dwell time. Dirty tables accumulate as guests leave
    and are cleared at a rate set by spare crew.
    """
    rng = random.Random(seed + len(scenario) + staff * 13)
    orders = hourly_orders(DEMO_DAY, DEMO_WEEK_IDX, scenario, rng)
    sc = SCENARIOS[scenario]

    CAP = {"queue": 18, "pickup": 12, "seatA": 24, "seatB": 24}
    BAR_PER_STAFF = 34.0                # orders/hour throughput per crew member on bar
    seat_cap_b = CAP["seatB"] if seat_b_open else 0

    minutes = (CLOSE_HOUR - OPEN_HOUR) * 60
    q = p_ = seated_a = seated_b = dirty_a = dirty_b = 0.0
    out = {"queue": [], "pickup": [], "seatA": [], "seatB": []}
    dirty_trace = {"seatA": [], "seatB": []}

    for m in range(minutes):
        hour = OPEN_HOUR + m // 60
        frac = (m % 60) / 60.0
        h0 = orders.get(hour, 0)
        h1 = orders.get(hour + 1, orders.get(hour, 0))
        rate = (h0 * (1 - frac) + h1 * frac) / 60.0 * sc["arrival_spread"]
        cluster = 1.30 if (m % 60) < 15 else 0.925
        # arrivals are a count, not a continuous flow: draw from a Poisson
        # process so quiet stretches are genuinely quiet and busy stretches
        # genuinely spike. A smooth flow makes every zone sit at its mean,
        # which hides exactly the moments the floor decisions are about.
        lam = max(0.0, rate * cluster * rng.uniform(0.85, 1.15))
        arrivals = poisson(lam, rng)

        q += arrivals
        serve_cap = BAR_PER_STAFF * staff / 60.0 * rng.uniform(0.9, 1.1)
        served = min(q, serve_cap) * (1.0 if q > 0.5 else 0.95)
        q -= served
        p_ += served

        # --- balking ------------------------------------------------------
        # A queue with no ceiling is not a queue, it is a backlog. When the
        # line is long enough that people can see it, some of them leave
        # without ordering — the walkway holds ~18 and the till queue is
        # visibly bad well before that.
        #
        # Without this the mall-event peak (147 orders/h against 1.7/min of
        # bar throughput) built a queue that grew all afternoon, and the
        # queue sat pinned at its display clamp for 648 of 840 minutes. Every
        # downstream number — seats, dwell, dirty tables — inherited that
        # fiction. Balking is also the honest behaviour: the shop loses the
        # sale, which is exactly the cost the forecast exists to avoid.
        BALK_AT = 14.0
        if q > BALK_AT:
            balk_p = min(0.55, (q - BALK_AT) * 0.045)
            balked = sum(1 for _ in range(int(q - BALK_AT)) if rng.random() < balk_p)
            q -= balked
        # a customer takes ~1.5 min from arrival to collecting the drink
        # drinks land on the pickup board, then customers collect them
        # (collection rate is limited, so a backlog builds during the rush)
        collect = min(p_, (1.33 + 0.12 * staff) * (1.0 if p_ > 0.3 else 0.9))
        p_ -= collect
        handed = collect

        # --- who sits down ------------------------------------------------
        # Mean seated time is BASE_DWELL * dwell, so the per-minute leaving
        # hazard is its reciprocal. Arrivals are integers, so dining-in must be
        # too: draw how many of this minute's arrivals actually take a seat.
        dwell_min = BASE_DWELL_MIN * sc["dwell"]
        dwell = min(0.5, 1.0 / dwell_min)
        dine_in_n = sum(1 for _ in range(arrivals) if rng.random() < DINE_IN)

        # --- departures ---------------------------------------------------
        # Each seated guest leaves with hazard 1/dwell per minute, so mean
        # seated time is exactly BASE_DWELL * dwell. Counted per guest so a
        # small seating zone can actually empty out.
        leave_a = sum(1 for _ in range(int(round(seated_a))) if rng.random() < dwell)
        leave_b = sum(1 for _ in range(int(round(seated_b))) if rng.random() < dwell)
        seated_a = max(0, seated_a - leave_a)
        seated_b = max(0, seated_b - leave_b)
        dirty_a += leave_a * DIRTY_RATE
        dirty_b += leave_b * DIRTY_RATE

        # --- clearing -----------------------------------------------------
        # Dirty tables are counted as whole tables, so hold them as integers
        # and clear a whole table at a time.
        #
        # The important detail: a floor body only clears when the bar is not
        # in trouble. During a rush everyone is on the bar and the tables pile
        # up — which is exactly the situation the AI is supposed to notice.
        # Modelling clearing at a constant rate made dirty tables impossible,
        # and a demo about "should I clean this table?" needs tables that are
        # actually dirty.
        dirty_a_i = int(dirty_a)
        dirty_b_i = int(dirty_b)
        floor_free = 1.0 if q < 5 else (0.55 if q < 10 else 0.25)
        clear_cap = max(0.0, (staff - 2) * 0.9 + 0.35) * floor_free
        if dirty_a_i > 0 and rng.random() < clear_cap * 0.6:
            dirty_a_i -= 1
        if dirty_b_i > 0 and rng.random() < clear_cap * 0.4:
            dirty_b_i -= 1
        # a zone cannot accumulate more dirty tables than it physically has
        dirty_a_i = min(dirty_a_i, DIRTY_MAX["seatA"])
        dirty_b_i = min(dirty_b_i, DIRTY_MAX["seatB"])
        dirty_a = dirty_a_i + (dirty_a - int(dirty_a))
        dirty_b = dirty_b_i + (dirty_b - int(dirty_b))

        # --- where they sit -----------------------------------------------
        # Seating B is physically open from 10:30 (the manager opens it ahead
        # of the lunch rush). Guests prefer A and only spill into B once A is
        # more than ~70% full, which is why the two zones fill at different
        # times and B is the one that sits empty in the quiet stretches.
        b_open_now = (m >= 150)
        seat_cap_now = seat_cap_b if b_open_now else 0
        prefer_a = CAP["seatA"] * 0.70
        steer = 0.55 if seated_a >= prefer_a else 0.0

        placed = 0
        for _ in range(dine_in_n):
            wants_b = rng.random() < steer
            if wants_b and seated_b < seat_cap_now:
                seated_b += 1
                placed += 1
            elif seated_a < CAP["seatA"]:
                seated_a += 1
                placed += 1
            elif seated_b < seat_cap_now:
                seated_b += 1
                placed += 1
            # else: no seat anywhere -> turned away (walk out with the cup)

        # pickup board shows whole drinks waiting (a customer sees "4 orders ready")
        out["queue"].append(round(min(q, 30), 2))
        out["pickup"].append(round(max(0.0, p_), 2))
        out["seatA"].append(round(seated_a, 2))
        out["seatB"].append(round(seated_b, 2))
        dirty_trace["seatA"].append(round(dirty_a, 2))
        dirty_trace["seatB"].append(round(dirty_b, 2))

    return {
        "scenario": scenario,
        "date": DEMO_DAY.isoformat(),
        "minutes": minutes,
        "cap": CAP,
        "zones": out,
        "dirty": dirty_trace,
    }


def main():
    history = build_history()
    live = {name: zone_trace(name) for name in SCENARIOS}
    ground_truth = {
        name: hourly_orders(DEMO_DAY, DEMO_WEEK_IDX, name, random.Random(SEED + 7))
        for name in SCENARIOS
    }

    payload = {
        "meta": {
            "generated": "2026-12-09",
            "seed": SEED,
            "hours": HOURS,
            "zones": ZONES,
            "open_hour": OPEN_HOUR,
            "close_hour": CLOSE_HOUR,
            "history_start": START.isoformat(),
            "history_days": N_DAYS,
            "demo_day": DEMO_DAY.isoformat(),
            "base_level": BASE_LEVEL,
            "base_shape": {str(k): v for k, v in BASE_SHAPE.items()},
            "dow_mult": DOW_MULT,
        },
        "history": history,
        "live": live,
        "ground_truth": ground_truth,
        "scenarios": SCENARIOS,
    }

    (OUT / "lancar_data.json").write_text(json.dumps(payload, separators=(",", ":")))
    (ROOT / "js" / "mockdata.js").write_text(
        "/* auto-generated by data/generate_data.py - do not edit by hand */\n"
        "window.LANCAR_DATA = " + json.dumps(payload, separators=(",", ":")) + ";\n"
    )

    print(f"history rows      : {len(history)}")
    print(f"live traces       : {len(live)} scenarios x {live['normal']['minutes']} min")
    print(f"demo day truth    : {ground_truth['normal']}")
    print(f"written           : {OUT/'lancar_data.json'}")


if __name__ == "__main__":
    main()
