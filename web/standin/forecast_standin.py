#!/usr/bin/env python3
"""Stand-in demand forecast for the Lancar demo.

Real model, real test, small feature set. It is a stand-in only in the sense that
it is not the forecast owner's model: it trains on public Maven Roasters data for
the Hell's Kitchen outlet and predicts orders per hour.

Run from the repo root:

    python3 web/standin/forecast_standin.py

Writes web/data/forecast.json, web/data/roster.json and web/data/forecast-report.json.
Standard library plus numpy. Deterministic: same output every run.
"""

import csv
import json
import math
import os
from datetime import date, timedelta

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))          # web/standin -> web -> repo root
CSV_PATH = os.path.join(ROOT, "data", "coffee-shop-sales-revenue.csv")
OUT_DIR = os.path.join(ROOT, "web", "data")

OUTLET = "Hell's Kitchen"
HOURS = list(range(6, 21))                              # 06:00 .. 20:00
N_HOURS = len(HOURS)
FIRST_DAY = date(2023, 1, 1)
LAST_DAY = date(2023, 6, 30)

TEST_DAYS = 28
LAG_WEEKS = 4
RIDGE = 1.0
TREND_CENTRE = 90.0                                     # middle of the 181-day window, in days
TREND_SCALE = 100.0

FORECAST_START = date(2026, 12, 9)                      # a Wednesday
FORECAST_DAYS = 7
MALL_EVENT_HOURS = range(11, 16)                        # 11:00 .. 15:00
MALL_EVENT_LIFT = 1.8

SRC = "stand-in"
NOTE = ("A Poisson regression on the hour, the weekday and the same hour over the previous four "
        "weeks, tested on 28 days it had not seen. The result is under the roster. It is a stand-in "
        "with a small feature set until the team's fuller model replaces it. The chart puts the "
        "model's next seven days under this week's dates.")
NOTE_MALL_EVENT = ("Mall event: orders, low and high multiplied by 1.8 for 11:00-15:00. "
                   "We chose the 1.8 for this demo. The model did not learn it.")


# --------------------------------------------------------------------------- data

def load_orders():
    """Orders per (day, hour) for one outlet. One order = one distinct date + time."""
    seen = set()
    with open(CSV_PATH, newline="", encoding="utf-8") as handle:
        reader = csv.DictReader(handle, delimiter="|")
        for row in reader:
            if row["store_location"].strip() != OUTLET:
                continue
            day = date.fromisoformat(row["transaction_date"].strip())
            stamp = row["transaction_time"].strip()
            seen.add((day, int(stamp[:2]), stamp))
    counts = {}
    for day, hour, _stamp in seen:
        key = (day, hour)
        counts[key] = counts.get(key, 0) + 1
    return counts


def build_panel(counts):
    """Dense (days x hours) matrix of order counts, missing hours filled with 0."""
    days = []
    day = FIRST_DAY
    while day <= LAST_DAY:
        days.append(day)
        day += timedelta(days=1)
    panel = np.zeros((len(days), N_HOURS), dtype=float)
    for i, day in enumerate(days):
        for j, hour in enumerate(HOURS):
            panel[i, j] = counts.get((day, hour), 0)
    return days, panel


def lag_feature(panel):
    """Mean orders for the same hour and weekday over the previous 4 weeks.

    Only rows strictly before the target day are used, so the feature can never
    see the day it is predicting. Weeks that fall outside the data are skipped;
    with no history at all the lag is 0 (log1p -> 0).
    """
    n_days = panel.shape[0]
    lag = np.zeros_like(panel)
    for i in range(n_days):
        prior = [panel[i - 7 * k] for k in range(1, LAG_WEEKS + 1) if i - 7 * k >= 0]
        if prior:
            lag[i] = np.mean(np.vstack(prior), axis=0)
    return lag


# ------------------------------------------------------------------------ features

def design_row(day_index, dow, hour_index, lag_value):
    """One row of the design matrix. Column order is fixed; see FEATURES."""
    row = np.zeros(1 + N_HOURS + 7 + N_HOURS + 2)
    row[0] = 1.0                                        # intercept
    row[1 + hour_index] = 1.0                           # hour of day
    row[1 + N_HOURS + dow] = 1.0                        # day of week
    if dow >= 5:                                        # hour x weekend
        row[1 + N_HOURS + 7 + hour_index] = 1.0
    row[1 + N_HOURS + 7 + N_HOURS] = (day_index - TREND_CENTRE) / TREND_SCALE
    row[1 + N_HOURS + 7 + N_HOURS + 1] = math.log1p(max(lag_value, 0.0))
    return row


def design_matrix(days, panel, lag, start, stop):
    """Design matrix and target for rows [start, stop)."""
    rows = (stop - start) * N_HOURS
    x = np.zeros((rows, 1 + N_HOURS + 7 + N_HOURS + 2))
    y = np.zeros(rows)
    k = 0
    for i in range(start, stop):
        dow = days[i].weekday()
        for j in range(N_HOURS):
            x[k] = design_row(i, dow, j, lag[i, j])
            y[k] = panel[i, j]
            k += 1
    return x, y


FEATURES = [
    "intercept",
    "hour of day, one-hot 06-20",
    "day of week, one-hot Mon-Sun",
    "hour x weekend interaction",
    "linear trend on day index",
    "log1p of mean orders for the same hour and weekday over the previous 4 weeks",
]


# --------------------------------------------------------------------------- model

def fit_poisson(x, y, ridge=RIDGE, iters=60, tol=1e-10):
    """Poisson regression by iteratively reweighted least squares, small ridge."""
    n_features = x.shape[1]
    beta = np.zeros(n_features)
    beta[0] = math.log(max(float(np.mean(y)), 1e-6))
    penalty = np.full(n_features, ridge)
    penalty[0] = 0.0                                    # never shrink the intercept
    for _ in range(iters):
        eta = np.clip(x @ beta, -20.0, 20.0)
        mu = np.exp(eta)
        weight = np.maximum(mu, 1e-9)
        z = eta + (y - mu) / weight
        xw = x * weight[:, None]
        lhs = x.T @ xw + np.diag(penalty)
        rhs = xw.T @ z
        updated = np.linalg.solve(lhs, rhs)
        if np.max(np.abs(updated - beta)) < tol:
            beta = updated
            break
        beta = updated
    return beta


def predict(x, beta):
    return np.exp(np.clip(x @ beta, -20.0, 20.0))


def scores(actual, predicted):
    error = actual - predicted
    return {
        "mae": round(float(np.mean(np.abs(error))), 3),
        "wape": round(float(np.sum(np.abs(error)) / np.sum(actual)), 4),
        "bias": round(float(np.mean(error)), 3),
    }


# ------------------------------------------------------------------------ outputs

def dump_rows(path, head, rows):
    """JSON with the header keys one per line and the rows one per line."""
    lines = ["  %s: %s" % (json.dumps(k, ensure_ascii=False), json.dumps(v, ensure_ascii=False))
             for k, v in head.items()]
    body = ",\n".join("    " + json.dumps(r, ensure_ascii=False, separators=(", ", ": "))
                      for r in rows)
    text = "{\n" + ",\n".join(lines) + ',\n  "rows": [\n' + body + "\n  ]\n}\n"
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(text)


def dump_plain(path, obj):
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(obj, handle, ensure_ascii=False, indent=2)
        handle.write("\n")


RUSH_ORDERS = 35                                        # an hour at or above this is a rush
TILL_PER_HOUR = 60                                      # one order point: about a minute an order
DRINKS_PER_BARISTA = 30                                 # about two minutes a drink
FLOOR_FROM = 20                                         # from here someone has to keep the tables turning


def crew_needed(orders):
    """Crew for one hour, station by station, at the simulator's own service rates.

    One spare hand is added in a rush hour: that is the person a live alert can move.
    """
    tills = max(1, int(math.ceil(orders / float(TILL_PER_HOUR))))
    baristas = max(1, int(math.ceil(orders / float(DRINKS_PER_BARISTA))))
    floor = 1 if orders >= FLOOR_FROM else 0
    spare = 1 if orders >= RUSH_ORDERS else 0
    return min(7, tills + baristas + floor + spare)


def decision_scores(actual, predicted):
    """How often the forecast leads to the same decision the real hour needed."""
    need_actual = np.array([crew_needed(v) for v in actual])
    need_pred = np.array([crew_needed(v) for v in predicted])
    rush_actual = actual >= RUSH_ORDERS
    rush_pred = predicted >= RUSH_ORDERS
    return {
        "hours": int(actual.size),
        "crew_exact_share": round(float(np.mean(need_pred == need_actual)), 3),
        "crew_within_one_share": round(float(np.mean(np.abs(need_pred - need_actual) <= 1)), 3),
        "crew_short_share": round(float(np.mean(need_pred < need_actual)), 3),
        "rush_hours": int(np.sum(rush_actual)),
        "rush_hours_flagged": int(np.sum(rush_actual & rush_pred)),
        "rush_false_alarms": int(np.sum(~rush_actual & rush_pred)),
    }


def crew_planned(hour):
    return 2 if hour == 6 else 4


def clock(hour):
    return "%02d:00" % (hour % 24)


def main():
    counts = load_orders()
    days, panel = build_panel(counts)
    lag = lag_feature(panel)
    n_days = len(days)

    train_stop = n_days - TEST_DAYS
    test_from, test_to = days[train_stop], days[-1]

    # --- honest test: fit on everything before the last 28 days -------------
    x_train, y_train = design_matrix(days, panel, lag, 0, train_stop)
    x_test, y_test = design_matrix(days, panel, lag, train_stop, n_days)
    beta = fit_poisson(x_train, y_train)
    pred_test = predict(x_test, beta)
    model_scores = scores(y_test, pred_test)

    # --- baseline: same hour, same weekday, one week earlier ----------------
    base_test = np.zeros_like(y_test)
    k = 0
    for i in range(train_stop, n_days):
        for j in range(N_HOURS):
            base_test[k] = panel[i - 7, j]
            k += 1
    baseline_scores = scores(y_test, base_test)

    # --- band: 10th and 90th percentile of actual/predicted, per hour ------
    ratios = y_test / np.maximum(pred_test, 1e-9)
    band = {}
    for j, hour in enumerate(HOURS):
        group = ratios[j::N_HOURS]
        if group.size < 5:
            group = ratios
        band[hour] = (float(np.percentile(group, 10)), float(np.percentile(group, 90)))

    low_test = np.array([pred_test[i] * band[HOURS[i % N_HOURS]][0] for i in range(y_test.size)])
    high_test = np.array([pred_test[i] * band[HOURS[i % N_HOURS]][1] for i in range(y_test.size)])
    coverage = float(np.mean((y_test >= low_test) & (y_test <= high_test)))

    # Same test, core trading hours only: the sparse hours below are a quirk of
    # the public data (they are only traded on some days) and they dominate the
    # headline error, so the summary reports both.
    hours_test = np.array([HOURS[i % N_HOURS] for i in range(y_test.size)])
    core = (hours_test >= 8) & (hours_test <= 19)
    core_wape = float(np.sum(np.abs(y_test - pred_test)[core]) / np.sum(y_test[core]))
    sparse = [(h, int(np.count_nonzero(panel[:, HOURS.index(h)]))) for h in (6, 7, 20)]

    # --- refit on all the data for the final forecast ----------------------
    x_all, y_all = design_matrix(days, panel, lag, 0, n_days)
    beta_all = fit_poisson(x_all, y_all)

    future_days = [days[-1] + timedelta(days=1 + k) for k in range(FORECAST_DAYS)]
    future_lag = np.zeros((FORECAST_DAYS, N_HOURS))
    for k in range(FORECAST_DAYS):
        prior = [panel[n_days - 7 * w] for w in range(1, LAG_WEEKS + 1)]
        future_lag[k] = np.mean(np.vstack(prior), axis=0)

    # The 7 days after the end of the data, one per weekday.
    by_weekday = {}
    for k, day in enumerate(future_days):
        x_future = np.zeros((N_HOURS, x_all.shape[1]))
        for j in range(N_HOURS):
            x_future[j] = design_row(n_days + k, day.weekday(), j, future_lag[k, j])
        by_weekday[day.weekday()] = predict(x_future, beta_all)

    base_rows = []
    for k in range(FORECAST_DAYS):
        day = FORECAST_START + timedelta(days=k)
        mu = by_weekday[day.weekday()]
        for j, hour in enumerate(HOURS):
            orders = int(round(mu[j]))
            low = max(0, int(round(mu[j] * band[hour][0])))
            high = int(round(mu[j] * band[hour][1]))
            low = min(low, orders)
            high = max(high, orders)
            base_rows.append({"date": day.isoformat(), "hour": hour, "orders": orders,
                              "low": low, "high": high, "scenario": "base"})

    mall_rows = []
    for row in base_rows:
        if row["hour"] in MALL_EVENT_HOURS:
            mall_rows.append({"date": row["date"], "hour": row["hour"],
                              "orders": int(round(row["orders"] * MALL_EVENT_LIFT)),
                              "low": int(round(row["low"] * MALL_EVENT_LIFT)),
                              "high": int(round(row["high"] * MALL_EVENT_LIFT)),
                              "scenario": "mall_event"})
        else:
            mall_rows.append(dict(row, scenario="mall_event"))

    os.makedirs(OUT_DIR, exist_ok=True)
    dump_rows(os.path.join(OUT_DIR, "forecast.json"),
              {"source": SRC,
               "trained_on": "Maven Roasters, Hell's Kitchen outlet, 2023-01-01 to 2023-06-30 "
                             "(public CC0 data)",
               "note": NOTE,
               "note_mall_event": NOTE_MALL_EVENT},
              base_rows + mall_rows)

    # --- roster for the first forecast day, both scenarios ------------------
    roster_rows = []
    for scenario in ("base", "mall_event"):
        for row in base_rows + mall_rows:
            if row["date"] != FORECAST_START.isoformat() or row["scenario"] != scenario:
                continue
            needed = crew_needed(row["orders"])
            planned = crew_planned(row["hour"])
            roster_rows.append({"scenario": scenario, "hour": row["hour"],
                                "crew_needed": needed, "crew_planned": planned,
                                "part_timers": max(0, needed - planned),
                                "over_rostered": max(0, planned - needed)})
    roster_rows.sort(key=lambda r: (r["scenario"] != "base", r["hour"]))

    dump_rows(os.path.join(OUT_DIR, "roster.json"),
              {"source": SRC,
               "rule": "crew_needed = 1 order point per 60 orders an hour + 1 barista per 30 "
                       "+ 1 on the floor from 20 orders an hour + 1 spare hand in an hour forecast "
                       "at 35 or more (a rush); "
                       "crew_planned is the full-time crew, 4 from 07:00 to 20:00 and 2 at 06:00; "
                       "part_timers = max(0, crew_needed - crew_planned); "
                       "over_rostered = max(0, crew_planned - crew_needed)"},
              roster_rows)

    # --- report ------------------------------------------------------------
    weekday_hours = np.zeros(N_HOURS)
    weekday_days = 0
    for i, day in enumerate(days):
        if day.weekday() < 5:
            weekday_hours += panel[i]
            weekday_days += 1
    average_weekday = weekday_hours / max(weekday_days, 1)
    busiest = sorted(range(N_HOURS), key=lambda j: -average_weekday[j])[:3]

    report = {
        "source": SRC,
        "test_days": TEST_DAYS,
        "test_from": test_from.isoformat(),
        "test_to": test_to.isoformat(),
        "model": model_scores,
        "baseline_last_week": baseline_scores,
        "band_coverage": round(coverage, 3),
        "decision": {"rush_level": RUSH_ORDERS,
                     "model": decision_scores(y_test, pred_test),
                     "baseline_last_week": decision_scores(y_test, base_test)},
        "rows_train": int(x_train.shape[0]),
        "rows_test": int(x_test.shape[0]),
        "features": FEATURES,
        "busiest_hours": [{"hour": HOURS[j], "orders": round(float(average_weekday[j]), 1)}
                          for j in busiest],
    }
    dump_plain(os.path.join(OUT_DIR, "forecast-report.json"), report)

    # --- short summary -----------------------------------------------------
    print("Stand-in forecast: %d days x %d hours, %d + %d rows written"
          % (FORECAST_DAYS, N_HOURS, len(base_rows), len(mall_rows)))
    print("Trained on %d rows (%s to %s), tested on %d rows (%s to %s)"
          % (report["rows_train"], days[0], days[train_stop - 1], report["rows_test"],
             test_from, test_to))
    print("Model     MAE %6.2f  WAPE %5.1f%%  bias %+6.2f"
          % (model_scores["mae"], 100 * model_scores["wape"], model_scores["bias"]))
    print("Baseline  MAE %6.2f  WAPE %5.1f%%  bias %+6.2f   (same hour, same weekday, one week earlier)"
          % (baseline_scores["mae"], 100 * baseline_scores["wape"], baseline_scores["bias"]))
    verdict = "beats" if model_scores["wape"] < baseline_scores["wape"] else "does not beat"
    print("The model %s the last-week baseline on WAPE. %.0f%% of test hours fall inside the band."
          % (verdict, 100 * coverage))
    for name, d in (("Model   ", report["decision"]["model"]),
                    ("Baseline", report["decision"]["baseline_last_week"])):
        print("%s crew number right in %.0f%% of hours, within one in %.0f%%, short in %.0f%%; "
              "rush hours flagged %d of %d, false alarms %d"
              % (name, 100 * d["crew_exact_share"], 100 * d["crew_within_one_share"],
                 100 * d["crew_short_share"], d["rush_hours_flagged"], d["rush_hours"],
                 d["rush_false_alarms"]))
    print("  Band coverage is measured on the same test residuals that set the band, so it is optimistic.")
    print("  Hours 08:00-19:00 alone: model WAPE %.1f%%. Hours %s are only traded on %s of %d days,"
          % (100 * core_wape, "/".join("%02d" % h for h, _ in sparse),
             "/".join(str(n) for _, n in sparse), n_days))
    print("  so they are mostly zeros-or-open and carry most of the headline error.")
    print("Busiest weekday hours: " + ", ".join(
        "%s (%.1f orders)" % (clock(item["hour"]), item["orders"]) for item in report["busiest_hours"]))


if __name__ == "__main__":
    main()
