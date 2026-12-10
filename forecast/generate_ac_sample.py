#!/usr/bin/env python3
"""
Lancar — AC thermal sample data generator
==========================================

Produces `data/ac_sample.csv`, a ~100-row minute-level table of the inputs the
indoor-temperature model learns from.

WHY THIS EXISTS
---------------
The prototype's AC was a two-value rule (24 °C normally, 26 °C in eco). A rule
is not a forecast: it cannot answer "will the room still be comfortable when
the 12:00 rush lands?". To answer that we need to predict indoor temperature a
few minutes ahead from things we can actually measure, and to do that we need a
table of those measurements.

TWO ZONES, NOT ONE ROOM
------------------------
Seating A and Seating B are separate conditioned spaces with separate units,
so they are sampled separately and carry different physics:

    Seating A   the older half. Opens onto the mall walkway, so every time
                the door swings it pulls in corridor air — a high envelope
                conductance. It also has the west glazing, so it takes a large
                solar gain, and its single cassette is smaller and derates
                harder in the heat.

    Seating B   the newer extension. Better glazing, smaller envelope loss,
                less solar gain, and a bigger unit that holds its setpoint
                more easily.

That difference is the point of the data: it is why two rooms five metres
apart can disagree about comfort, and why the forecast has to be per-zone.

THE PHYSICS (this is a first-order energy balance, not random numbers)
---------------------------------------------------------------------
A room's heat content changes by what comes in minus what the AC takes out:

    C * dT/dt  =  Q_occupants + Q_solar + Q_envelope  -  Q_cooling

    Q_occupants = N * 110 W          each guest is ~110 W sensible
    Q_envelope  = UA * (T_out - T_in)   conduction through walls/glass
    Q_cooling   = units * 1.45 kW * headroom   what the running units remove

so the per-minute change in temperature is

    dT = ( N*0.11 + solar + UA*(T_out - T_in) - units*1.45*headroom*duty ) / C

with C the effective thermal capacitance of the space. That is the relation the
model is supposed to recover, and the numbers below are chosen so it does.

The table is deterministic: same seed, same bytes, so every figure quoted in a
write-up can be regenerated.

Column notes
------------
minute            minutes since 08:00 (0..839), the simulator's clock
time              HH:MM for humans
scenario          which of the five operating scenarios the row came from
zone              which conditioned space the reading belongs to
occupancy         people physically inside that zone
queue             people waiting at the bar (they add heat, they are not seated)
outdoor_c         outdoor dry-bulb temperature, °C
setpoint_c        what the AC is currently asked to hold, °C
ac_units_on       how many of the zone's units are running
ac_kw             measured electrical draw of those units, kW
co2_ppm           CO2 concentration — the ventilation proxy
indoor_c          measured indoor temperature, °C  (the target)
indoor_c_next5    indoor_c five minutes later        (the label, 1-5 min horizon)

Usage
-----
    python3 data/generate_ac_sample.py
"""

import csv
import math
import random
from pathlib import Path

SEED = 20261209
ROWS = 100
OUT = Path(__file__).with_name("ac_sample.csv")

# ---- physical constants, per zone -----------------------------------------
# A small cafe: one or two split units, NOT a 22 kW commercial system. The
# cooling capacity has to sit in the same order of magnitude as the load, or
# the room snaps to setpoint in one minute and the temperature stops moving —
# which makes the dataset useless for forecasting. These numbers keep the
# balance near the edge, which is exactly where a forecast earns its keep.
#
# The AC is deliberately undersized for the lunch peak. That is the whole
# point: a system that always holds setpoint has nothing to forecast. A system
# that loses ground when the room fills is exactly the one a manager needs a
# warning about, and it is what real single-split cafes actually experience.
ZONES = {
    "Seating A": dict(
        C=200.0,        # effective thermal capacitance, kJ/K (fabric + air)
        UA=0.220,       # envelope conductance, kW/K — the walkway door
        Q_GUEST=0.11,   # kW sensible heat per guest
        Q_UNIT=1.45,    # kW of cooling per unit, at the wall (COP included)
        HEADROOM=0.58,  # the small cassette delivers 58 % of nominal when hot
        SOLAR_PEAK=1.15,# kW of solar gain at midday through the west glazing
        SPARE=1,        # one standby unit the manager can switch on
    ),
    "Seating B": dict(
        C=440.0,        # more fabric, slower to swing
        UA=0.072,       # better glazing, less corridor air
        Q_GUEST=0.11,
        Q_UNIT=1.45,
        HEADROOM=0.72,  # the larger unit keeps more of its capacity
        SOLAR_PEAK=0.26,
        SPARE=1,
    ),
}

Q_BAR = 0.09          # kW per person standing at the bar

# scenario multipliers — the same five the simulator uses
SCENARIOS = {
    #            occupancy  outdoor  setpoint  units
    "normal":    (1.00, 32.0, 24.0, 1),
    "mall_event": (1.28, 32.0, 24.0, 1),
    "promo":     (1.22, 32.0, 24.0, 1),
    "rain":      (0.82, 27.5, 24.0, 1),
    "festive":   (1.15, 33.5, 24.0, 2),
}


def solar(minute: float, peak: float) -> float:
    """Solar gain, zero at 08:00 and 22:00, peaking near 13:00."""
    h = minute / 60.0
    if h < 8 or h > 22:
        return 0.0
    return peak * math.sin(math.pi * (h - 8) / 14.0) ** 2


def occupancy_profile(minute: float, mult: float) -> float:
    """A cafe day: quiet morning, lunch peak, afternoon lull, evening bump."""
    h = minute / 60.0
    base = (
        6.0
        + 16.0 * math.exp(-((h - 12.4) ** 2) / 1.1)   # lunch
        + 7.0 * math.exp(-((h - 9.0) ** 2) / 2.0)     # breakfast
        + 9.0 * math.exp(-((h - 18.2) ** 2) / 1.6)    # evening
    )
    return base * mult


def simulate(scenario: str, zone: str, minutes: int, rng: random.Random):
    """Integrate the energy balance forward one minute at a time."""
    occ_mult, t_out, setpoint, base_units = SCENARIOS[scenario]
    p = ZONES[zone]

    # start a little warm — the store has just opened and the AC is catching up
    t_in = t_out - 6.0

    trace = []
    for m in range(minutes):
        # Seating B is the newer half and runs a touch quieter than A.
        zone_mult = 1.0 if zone == "Seating A" else 0.92
        n = occupancy_profile(m, occ_mult * zone_mult) + rng.gauss(0, 1.2)
        n = max(0.0, n)
        # people in the queue are standing, and they are extra bodies
        queue = max(0.0, (n - 17.0) * 0.9) if n > 17 else 0.0

        # --- energy balance over one minute ---
        q_people = n * p["Q_GUEST"] + queue * Q_BAR
        q_env = p["UA"] * (t_out - t_in)
        q_solar = solar(m, p["SOLAR_PEAK"])

        # A thermostat is not a hard clamp. Above setpoint the units run flat
        # out; below it they modulate down and cycle. This is what lets the
        # temperature drift up when the room fills faster than the units can
        # pull it back — the situation the forecast is supposed to warn about.
        if t_in > setpoint + 0.15:
            duty = 1.0
        elif t_in < setpoint - 0.15:
            duty = 0.0          # compressor off, room drifts up under load
        else:
            duty = 0.55 + rng.gauss(0, 0.06)
            duty = min(1.0, max(0.0, duty))

        # A real manager turns on the standby unit when the room runs hot —
        # which is why the plant is not simply "1 unit, always". Modelling the
        # switch keeps the temperature inside a believable band instead of
        # pinning it at outdoor temperature for a third of the day.
        units = base_units + (1 if (t_in > setpoint + 1.2) else 0)
        units = min(units, 2)

        q_cool = units * p["Q_UNIT"] * p["HEADROOM"] * duty

        dT = (q_people + q_env + q_solar - q_cool) / p["C"] * 60.0
        t_in = t_in + dT + rng.gauss(0, 0.012)

        # physical bounds only — no artificial pinning to setpoint
        t_in = max(setpoint - 1.6, min(t_in, t_out))

        co2 = 430 + n * 11.5 + rng.gauss(0, 18)
        ac_kw = units * 1.5 * duty     # 1.5 kW electrical per unit at full duty

        trace.append(
            dict(
                minute=m,
                occupancy=n,
                queue=queue,
                outdoor_c=t_out + rng.gauss(0, 0.15),
                setpoint_c=setpoint,
                ac_units_on=units,
                ac_kw=ac_kw,
                co2_ppm=co2,
                indoor_c=t_in,
            )
        )
    return trace


def main():
    # Spread the 100 rows across both zones and all five scenarios, so the
    # model sees more than one operating regime and more than one room.
    # 10 rows per (scenario, zone) pair = 100 rows.
    zone_names = list(ZONES)
    per_pair = ROWS // (len(SCENARIOS) * len(zone_names))
    rows = []

    for name in SCENARIOS:
        for zi, zone in enumerate(zone_names):
            # NOTE: `hash(name)` must NOT be used here. Python salts str hashes
            # per process unless PYTHONHASHSEED is set, so the seed — and
            # therefore every number in the CSV — changed on every run. A
            # stable per-scenario offset keeps the file byte-identical.
            offset = sum((i + 1) * ord(c) for i, c in enumerate(name))
            trace = simulate(
                name, zone, 840,
                random.Random(SEED + offset + zi * 37),
            )
            # sample distinct minutes spread across the trading day
            step = 840 // per_pair
            picks = [min(839, 60 + i * step) for i in range(per_pair)]
            for m in picks:
                r = trace[m]
                nxt = trace[min(839, m + 5)]
                rows.append(
                    dict(
                        minute=r["minute"],
                        time=f"{8 + r['minute'] // 60:02d}:{r['minute'] % 60:02d}",
                        scenario=name,
                        zone=zone,
                        occupancy=round(r["occupancy"], 1),
                        queue=round(r["queue"], 1),
                        outdoor_c=round(r["outdoor_c"], 2),
                        setpoint_c=round(r["setpoint_c"], 1),
                        ac_units_on=r["ac_units_on"],
                        ac_kw=round(r["ac_kw"], 2),
                        co2_ppm=round(r["co2_ppm"]),
                        indoor_c=round(r["indoor_c"], 2),
                        indoor_c_next5=round(nxt["indoor_c"], 2),
                    )
                )

    rows.sort(key=lambda r: (r["zone"], r["minute"], r["scenario"]))

    with OUT.open("w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader()
        w.writerows(rows)

    print(f"wrote {OUT}  ({len(rows)} rows)")
    for zone in zone_names:
        zs = [r for r in rows if r["zone"] == zone]
        temps = [r["indoor_c"] for r in zs]
        print(
            f"  {zone:10s} n={len(zs):3d}  "
            f"indoor {min(temps):.2f}–{max(temps):.2f} °C  "
            f"occ {min(r['occupancy'] for r in zs):.1f}–"
            f"{max(r['occupancy'] for r in zs):.1f}"
        )
    print(f"outdoor range  : {min(r['outdoor_c'] for r in rows):.1f} – "
          f"{max(r['outdoor_c'] for r in rows):.1f} °C")


if __name__ == "__main__":
    main()
