#!/usr/bin/env python3
"""Why the forecast says what it says, hour by hour, for the demo day.

Refits the same model as web/standin/forecast_standin.py (same data, same code, imported from
that file) and splits each hour's forecast into the terms the model really has:

    orders = an average hour x time of day x day of week x the last four weeks x trend

The model is a Poisson regression, so the terms multiply. Each factor is centred on its
average, which moves a constant into "an average hour" and changes nothing else: the product
is the model's own number. The script stops if any hour disagrees with web/data/forecast.json.

Run from the repo root:  python3 web/next/tools/forecast_why.py
Writes web/next/data/forecast-why.js. Changes no other file.
"""

import importlib.util
import json
import math
import os
from datetime import timedelta

import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(HERE)))
spec = importlib.util.spec_from_file_location("standin", os.path.join(ROOT, "web", "standin", "forecast_standin.py"))
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

N = m.N_HOURS


def main():
    counts = m.load_orders()
    days, panel = m.build_panel(counts)
    lag = m.lag_feature(panel)
    n_days = len(days)
    x_all, y_all = m.design_matrix(days, panel, lag, 0, n_days)
    beta = m.fit_poisson(x_all, y_all)

    b0 = beta[0]
    b_hour = beta[1:1 + N]
    b_dow = beta[1 + N:1 + N + 7]
    b_wkend = beta[1 + N + 7:1 + N + 7 + N]
    b_trend = beta[1 + N + 7 + N]
    b_lag = beta[1 + N + 7 + N + 1]

    lag_col = x_all[:, -1]                       # log1p(lag) for every training row
    mean_hour, mean_dow, mean_lag = float(np.mean(b_hour)), float(np.mean(b_dow)), float(np.mean(lag_col))
    base = math.exp(b0 + mean_hour + mean_dow + b_lag * mean_lag)

    with open(os.path.join(ROOT, "web", "data", "forecast.json"), encoding="utf-8") as handle:
        published = {(r["date"], r["hour"]): r for r in json.load(handle)["rows"] if r["scenario"] == "base"}

    day = m.FORECAST_START
    future = [days[-1] + timedelta(days=1 + k) for k in range(m.FORECAST_DAYS)]
    k = [d.weekday() for d in future].index(day.weekday())
    prior = [panel[n_days - 7 * w] for w in range(1, m.LAG_WEEKS + 1)]
    lag_future = np.mean(np.vstack(prior), axis=0)
    dow = day.weekday()

    hours = []
    for j, hour in enumerate(m.HOURS):
        trend_x = (n_days + k - m.TREND_CENTRE) / m.TREND_SCALE
        f_hour = math.exp(b_hour[j] - mean_hour)
        f_dow = math.exp(b_dow[dow] - mean_dow)
        f_wkend = math.exp(b_wkend[j]) if dow >= 5 else 1.0
        f_lag = math.exp(b_lag * (math.log1p(max(lag_future[j], 0.0)) - mean_lag))
        f_trend = math.exp(b_trend * trend_x)
        mu = base * f_hour * f_dow * f_wkend * f_lag * f_trend
        row = m.design_row(n_days + k, dow, j, lag_future[j])
        direct = float(m.predict(row[None, :], beta)[0])
        assert abs(mu - direct) < 1e-6, (hour, mu, direct)
        want = published[(day.isoformat(), hour)]["orders"]
        assert int(round(mu)) == want, "hour %d: breakdown gives %d, forecast.json has %d" % (hour, round(mu), want)
        hours.append({"hour": hour, "orders": want, "exact": round(mu, 2),
                      "time_of_day": round(f_hour, 3), "weekday": round(f_dow, 3),
                      "recent": round(f_lag, 3), "recent_orders": round(float(lag_future[j]), 1),
                      "trend": round(f_trend, 3)})

    out = {
        "date": day.isoformat(), "weekday": day.strftime("%A"),
        "average_hour": round(base, 2),
        "trained_on": "Maven Roasters, Hell's Kitchen outlet, 2023-01-01 to 2023-06-30 (public CC0 data)",
        "note": "orders = average_hour x time_of_day x weekday x recent x trend, before rounding. "
                "recent_orders is the value the model is given for that hour: the mean of the same hour on "
                "one day in each of the previous four weeks (the same four days for every weekday).",
        "hours": hours,
    }
    path = os.path.join(ROOT, "web", "next", "data", "forecast-why.js")
    with open(path, "w", encoding="utf-8") as handle:
        handle.write("/* Written by web/next/tools/forecast_why.py. Do not edit by hand. */\n")
        handle.write("window.LancarWhy = " + json.dumps(out, ensure_ascii=False, indent=1) + ";\n")
    print("wrote", os.path.relpath(path, ROOT), "for", out["weekday"], out["date"], "average hour", out["average_hour"])
    for h in hours:
        print("  %02d:00  %3d = %.1f x %.2f x %.2f x %.2f (recent %.1f) x %.2f" % (
            h["hour"], h["orders"], base, h["time_of_day"], h["weekday"], h["recent"], h["recent_orders"], h["trend"]))


if __name__ == "__main__":
    main()
