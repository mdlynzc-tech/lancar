/* Results pane: what changed with Lancar in the simulation, and a way to check it in the browser.
   One global: LancarProof. Pure functions work in node; the DOM is touched only in mount. */
(function (g) {
  "use strict";

  var WITHOUT = "without_lancar";
  var WITH = "alerts_only";
  var METRICS = ["walkouts", "dirty_table_min", "drink_min_avg", "wait_min_avg"];
  // The fixed inputs of web/tests/run-before-after.js. Scenario, crew habit, ack delay and seeds come from the file.
  var REPLAY = { minutes: 180, date: "2026-12-09", forecast_scenario: "base", seeds: 30 };
  var PLOT_W = 640, PLOT_MIN_W = 280, PLOT_MAX_W = 1200;
  var MORNINGS = { rush: "rush mornings", normal_day: "ordinary mornings" };
  var ARM_LABEL = { without_lancar: "without Lancar", alerts_only: "with live alerts" };
  var METRIC_LABEL = { walkouts: "walk-outs", dirty_table_min: "dirty table-minutes", drink_min_avg: "drink wait", wait_min_avg: "queue wait" };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function arr(v) { return Object.prototype.toString.call(v) === "[object Array]" ? v : []; }
  function f1(x) { return x === null ? "?" : x.toFixed(1); }
  function f0(x) { return x === null ? "?" : String(Math.round(x)); }
  function fAuto(x) { return x === null ? "?" : (Math.round(x) === x ? String(x) : x.toFixed(1)); }
  function count(x, one, many) { return fAuto(x) + " " + (x === 1 ? one : (many || one + "s")); }
  function tenths(x) { return Math.round(x * 10); } // compare one-decimal values as integers, not floats

  // Same quantile and rounding as summarise() in runs.js, so medians computed here match the file.
  function median(values) {
    var v = values.filter(function (x) { return num(x) !== null; }).sort(function (a, b) { return a - b; });
    if (!v.length) return null;
    var pos = (v.length - 1) * 0.5, lo = Math.floor(pos), hi = Math.ceil(pos);
    return Math.round((v[lo] + (v[hi] - v[lo]) * (pos - lo)) * 100) / 100;
  }

  function parseKey(key) {
    var parts = typeof key === "string" ? key.split("/") : [];
    if (parts.length !== 2 || (parts[1] !== "table_rounds" && parts[1] !== "no_rounds")) return null;
    return { name: parts[0], rounds: parts[1] === "table_rounds" };
  }

  // Runs of the two arms matched by seed (by position when a run has no seed).
  function matched(wo, w) {
    var bySeed = {}, out = [];
    w.forEach(function (m, i) { bySeed[m && m.seed != null ? m.seed : "i" + i] = m; });
    wo.forEach(function (m, i) {
      var other = bySeed[m && m.seed != null ? m.seed : "i" + i];
      if (m && other) out.push({ seed: m.seed != null ? m.seed : i + 1, a: m, b: other });
    });
    return out;
  }

  function tally(pairs, key, storedBetter) {
    var better = 0, worse = 0, same = 0, worseSeeds = [];
    pairs.forEach(function (p) {
      var a = num(p.a[key]), b = num(p.b[key]);
      if (a === null || b === null) return;
      if (b < a) better++;
      else if (b > a) { worse++; worseSeeds.push({ seed: p.seed, without: a, with: b }); }
      else same++;
    });
    var total = better + worse + same;
    if (!total) return null;
    var stored = num(storedBetter);
    return { better: better, worse: worse, same: same, total: total, worse_seeds: worseSeeds,
             stored_better: stored, matches_stored: stored === null ? null : stored === better };
  }

  function armMedians(sc, arm) {
    var stored = sc.summary && sc.summary[arm], runs = arr(sc.runs && sc.runs[arm]), out = {}, any = false;
    METRICS.forEach(function (k) {
      var v = stored && stored[k] ? num(stored[k].median) : null;
      if (v === null && runs.length) v = median(runs.map(function (m) { return m && m[k]; }));
      out[k] = v;
      if (v !== null) any = true;
    });
    return any ? out : null;
  }

  // Lancar does not touch the till, so the queue wait should match the run without it in every arm.
  function queueSame(runs) {
    var base = arr(runs[WITHOUT]), arms = Object.keys(runs).filter(function (k) { return k !== WITHOUT; });
    if (!base.length || !arms.length) return null;
    return arms.every(function (arm) {
      var pairs = matched(base, arr(runs[arm]));
      return pairs.length === base.length && pairs.every(function (p) {
        return num(p.a.wait_min_avg) !== null && p.a.wait_min_avg === p.b.wait_min_avg;
      });
    });
  }

  function energySummary(ed) {
    var s = ed && ed.summary;
    if (!s || typeof s !== "object") return null;
    var base = s.all_units_on || null, lan = s.lancar || null;
    function pick(arm, k, stat) { return arm && arm[k] ? num(arm[k][stat || "median"]) : null; }
    var warmAbove = null;
    arr(ed.assumptions).forEach(function (a) {
      var m = typeof a === "string" && a.indexOf("warm_person_min") >= 0 ? /above\s*(\d+(?:\.\d+)?)\s*°/.exec(a) : null;
      if (m) warmAbove = Number(m[1]);
    });
    var days = arr(ed.runs && ed.runs.lancar).length;
    return {
      baseline_kwh: pick(base, "kwh"),
      lancar_kwh: pick(lan, "kwh"),
      saved_kwh: pick(lan, "saved_kwh"),
      saved_pct: pick(lan, "saved_pct"),
      saved_pct_min: pick(lan, "saved_pct", "min"),
      saved_pct_max: pick(lan, "saved_pct", "max"),
      days: days || null,
      zone_closed_hours: pick(lan, "seating_b_closed_hours"),
      warm_person_min: pick(lan, "warm_person_min"),
      warm_person_min_baseline: pick(base, "warm_person_min"),
      warm_above_c: warmAbove,
      more_walkout_days: num(ed.seeds_where_lancar_had_more_walkouts)
    };
  }

  /* ---------- pure functions ---------- */

  // Everything the pane shows, read from before-after.json and energy-day.json. Missing parts are null.
  function summarize(beforeAfter, energyDay) {
    var out = {
      loaded: false, source: null, scenario: null, scenario_name: null, rounds: null, ack_delay_s: null, runs_per_arm: null,
      medians: null, walkouts: null, dirty_tables: null, pairs: null, y_max: null, queue_same: null, energy: null
    };
    var ba = beforeAfter && typeof beforeAfter === "object" ? beforeAfter : null;
    if (ba) {
      out.loaded = true;
      out.source = typeof ba.source === "string" ? ba.source : null;
      out.ack_delay_s = num(ba.ack_delay_s);
      var key = typeof ba.headline === "string" ? ba.headline : null;
      var parsed = parseKey(key);
      var sc = key && ba.scenarios && typeof ba.scenarios === "object" ? ba.scenarios[key] : null;
      if (parsed) { out.scenario_name = parsed.name; out.rounds = parsed.rounds; }
      if (sc && typeof sc === "object") {
        out.scenario = key;
        var runs = sc.runs && typeof sc.runs === "object" ? sc.runs : {};
        var wo = arr(runs[WITHOUT]), w = arr(runs[WITH]);
        var a = armMedians(sc, WITHOUT), b = armMedians(sc, WITH);
        if (a || b) {
          out.medians = {};
          out.medians[WITHOUT] = a;
          out.medians[WITH] = b;
        }
        var pairs = matched(wo, w);
        var stored = sc.seeds_better_than_without && sc.seeds_better_than_without[WITH];
        out.walkouts = tally(pairs, "walkouts", stored && stored.walkouts);
        out.dirty_tables = tally(pairs, "dirty_table_min", stored && stored.dirty_table_min);
        if (pairs.length) {
          out.runs_per_arm = pairs.length;
          out.pairs = pairs.map(function (p) { return { seed: p.seed, without: num(p.a.walkouts), with: num(p.b.walkouts) }; });
          out.y_max = out.pairs.reduce(function (mx, p) { return Math.max(mx, p.without || 0, p.with || 0); }, 0);
        }
        out.queue_same = queueSame(runs);
      }
    }
    out.energy = energySummary(energyDay);
    return out;
  }

  function med(s, arm, k) { return s && s.medians && s.medians[arm] ? num(s.medians[arm][k]) : null; }

  // One plain sentence for use elsewhere on the page. Empty when the numbers are missing.
  function headline(summary) {
    var a = med(summary, WITHOUT, "walkouts"), b = med(summary, WITH, "walkouts");
    if (a === null || b === null) return "";
    var n = summary.runs_per_arm;
    var mornings = MORNINGS[summary.scenario_name] || "mornings";
    return (n ? n + " " + mornings : "Simulated " + mornings) + ", each run with and without Lancar: a median of " +
      count(a, "walk-out") + " without it and " + fAuto(b) + " with it (simulated).";
  }

  /* ---------- the paired dot plot (pure: returns an SVG string) ---------- */

  // width: the drawn width in pixels. viewBox units equal pixels at that width, so 11-unit text stays 11 px.
  function plotSVG(summary, width) {
    var W = Math.round(Math.min(PLOT_MAX_W, Math.max(PLOT_MIN_W, num(width) || PLOT_W)));
    var pairs = summary && arr(summary.pairs);
    if (!pairs || !pairs.length) {
      return '<svg class="pf-plot-svg" viewBox="0 0 ' + W + ' 30" role="img" aria-label="No per-morning runs">' +
             '<text class="pf-lab" x="0" y="18">No per-morning runs in the results file.</text></svg>';
    }
    var worse = pairs.filter(function (p) { return p.without !== null && p.with !== null && p.with > p.without; });
    var s = "";

    // legend, wrapped onto a second row when the plot is narrow
    var items = [["wo", "without Lancar"], ["w", "with live alerts"]];
    if (worse.length) items.push(["worse", "more walk-outs with Lancar"]);
    var lx = 0, ly = 12;
    items.forEach(function (it) {
      var iw = 20 + Math.round(it[1].length * 6.3);
      if (lx > 0 && lx + iw > W) { lx = 0; ly += 20; }
      if (it[0] === "wo") s += '<circle class="pf-dot-wo" cx="' + (lx + 6) + '" cy="' + (ly - 4) + '" r="5"/>';
      else if (it[0] === "w") s += '<circle class="pf-dot-w" cx="' + (lx + 6) + '" cy="' + (ly - 4) + '" r="3.5"/>';
      else s += '<line class="pf-pair-worse" x1="' + (lx + 6) + '" x2="' + (lx + 6) + '" y1="' + (ly - 11) + '" y2="' + (ly + 3) + '"/>';
      s += '<text class="pf-leg" x="' + (lx + 16) + '" y="' + ly + '">' + esc(it[1]) + "</text>";
      lx += iw + 16;
    });

    var narrow = W < 520;
    var x0 = 26, x1 = W - (narrow ? 54 : 64);
    var top = ly + 34, plotH = 168, base = top + plotH;
    var H = base + 44;
    var yMax = Math.max(1, num(summary.y_max) || 0);
    pairs.forEach(function (p) { yMax = Math.max(yMax, p.without || 0, p.with || 0); });
    var step = yMax <= 8 ? 1 : yMax <= 16 ? 2 : 5;
    yMax = Math.ceil(yMax / step) * step;
    function y(v) { return Math.round((base - (v / yMax) * plotH) * 10) / 10; }

    s += '<text class="pf-lab" x="0" y="' + (top - 12) + '">walk-outs per morning</text>';
    for (var t = 0; t <= yMax; t += step) {
      s += '<line class="' + (t === 0 ? "pf-axis" : "pf-grid") + '" x1="' + x0 + '" x2="' + x1 + '" y1="' + y(t) + '" y2="' + y(t) + '"/>';
      s += '<text class="pf-ylab" x="' + (x0 - 6) + '" y="' + (y(t) + 4) + '">' + t + "</text>";
    }

    var n = pairs.length, colW = (x1 - x0) / n;
    var rO = Math.max(2, Math.min(5, colW * 0.32)), rI = Math.round(rO * 0.65 * 10) / 10;
    var labelGap = 15, xs = [], placed = [], show = {};
    pairs.forEach(function (p, i) { xs.push(Math.round((x0 + colW * (i + 0.5)) * 10) / 10); });
    function isWorseAt(i) { var p = pairs[i]; return p.without !== null && p.with !== null && p.with > p.without; }
    pairs.map(function (p, i) { return { i: i, rank: isWorseAt(i) ? 0 : (i === 0 || p.seed % 5 === 0) ? 1 : colW >= 17 ? 2 : 3 }; })
      .filter(function (c) { return c.rank < 3; })
      .sort(function (a, b) { return a.rank - b.rank || a.i - b.i; })
      .forEach(function (c) {
        if (placed.every(function (x) { return Math.abs(x - xs[c.i]) >= labelGap; })) { placed.push(xs[c.i]); show[c.i] = true; }
      });
    pairs.forEach(function (p, i) {
      var cx = xs[i], isWorse = isWorseAt(i);
      s += '<g class="pf-seed" data-seed="' + esc(p.seed) + '">';
      if (p.without !== null && p.with !== null && p.with !== p.without) {
        s += '<line class="' + (isWorse ? "pf-pair pf-pair-worse" : "pf-pair") + '" x1="' + cx + '" x2="' + cx + '" y1="' + y(p.without) + '" y2="' + y(p.with) + '"/>';
      }
      if (p.without !== null) s += '<circle class="pf-dot-wo" cx="' + cx + '" cy="' + y(p.without) + '" r="' + rO + '"/>';
      if (p.with !== null) s += '<circle class="pf-dot-w" cx="' + cx + '" cy="' + y(p.with) + '" r="' + rI + '"/>';
      if (show[i]) {
        s += '<text class="' + (isWorse ? "pf-seedlab pf-seedlab-worse" : "pf-seedlab") + '" x="' + cx + '" y="' + (base + 16) + '">' + esc(p.seed) + "</text>";
      }
      s += "</g>";
    });
    s += '<text class="pf-lab pf-mid" x="' + Math.round((x0 + x1) / 2) + '" y="' + (base + 36) + '">morning (seed)</text>';

    // median ticks, right of the plot
    var ma = med(summary, WITHOUT, "walkouts"), mb = med(summary, WITH, "walkouts");
    if (ma !== null || mb !== null) {
      var tx = x1 + 10, tw = narrow ? 14 : 20;
      s += '<text class="pf-lab pf-mid" x="' + Math.round((tx + W) / 2) + '" y="' + (top - 12) + '">median</text>';
      if (ma !== null) s += '<line class="pf-med-wo" x1="' + tx + '" x2="' + (tx + tw) + '" y1="' + y(ma) + '" y2="' + y(ma) + '"/>';
      if (mb !== null) s += '<line class="pf-med-w" x1="' + tx + '" x2="' + (tx + tw) + '" y1="' + y(mb) + '" y2="' + y(mb) + '"/>';
      if (ma !== null) s += '<text class="pf-medlab" x="' + (tx + tw + 4) + '" y="' + (y(ma) + 4) + '">' + fAuto(ma) + "</text>";
      if (mb !== null && mb !== ma) s += '<text class="pf-medlab pf-medlab-w" x="' + (tx + tw + 4) + '" y="' + (y(mb) + 4) + '">' + fAuto(mb) + "</text>";
    }

    var label = "Walk-outs on each of " + n + " simulated mornings, without Lancar and with live alerts" +
      (worse.length ? ". More walk-outs with Lancar on morning " + worse.map(function (p) { return p.seed; }).join(", ") : "") + ".";
    return '<svg class="pf-plot-svg" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + esc(label) + '">' + s + "</svg>";
  }

  /* ---------- pane copy (pure: returns HTML) ---------- */

  function figure(label, before, after, unit, sub) {
    var html = '<div class="pf-fig"><div class="pf-fig-label">' + esc(label) + "</div>";
    if (before === null || after === null) {
      return html + '<div class="pf-fig-sub">Not in the results file.</div></div>';
    }
    html += '<div class="pf-fig-num"><span class="pf-nowrap">' + esc(before) + ' <span class="pf-to">→</span> <span class="pf-after">' + esc(after) +
            "</span></span>" + (unit ? ' <span class="pf-unit">' + esc(unit) + "</span>" : "") + "</div>";
    return html + (sub ? '<div class="pf-fig-sub">' + esc(sub) + "</div>" : "") + "</div>";
  }

  function costItems(s) {
    var out = [], n = s.runs_per_arm;
    var da = med(s, WITHOUT, "drink_min_avg"), db = med(s, WITH, "drink_min_avg");
    if (da !== null && db !== null) {
      if (tenths(db) > tenths(da)) {
        out.push("Drinks take longer: the median wait from ordering to drink in hand goes from " + f1(da) + " to " + f1(db) + " minutes.");
      } else if (tenths(db) === tenths(da)) {
        out.push("The median wait from ordering to drink in hand stays at " + f1(da) + " minutes.");
      } else {
        out.push("The median wait from ordering to drink in hand goes from " + f1(da) + " to " + f1(db) + " minutes.");
      }
    }
    var wk = s.walkouts;
    if (wk) {
      if (wk.worse) {
        var shown = wk.worse_seeds.slice(0, 3).map(function (p) {
          return "morning " + p.seed + ": " + fAuto(p.without) + " without Lancar, " + fAuto(p.with) + " with it";
        });
        var more = wk.worse - shown.length;
        out.push("Walk-outs went up on " + wk.worse + " of " + wk.total + " mornings (" + shown.join("; ") +
                 (more > 0 ? "; and " + more + " more" : "") + "). " + (wk.worse === 1 ? "It is" : "They are") + " the red " +
                 (wk.worse === 1 ? "line" : "lines") + " in the plot.");
      } else {
        out.push("No morning had more walk-outs with Lancar than without.");
      }
    }
    var qa = med(s, WITHOUT, "wait_min_avg"), qb = med(s, WITH, "wait_min_avg");
    if (qa !== null && qb !== null) {
      if (s.queue_same) {
        out.push("The queue to the till is no shorter: the wait to reach the till is the same with and without Lancar on every one of the " +
                 (n ? n + " " : "") + "mornings (median " + f1(qa) + " minutes). Lancar does not shorten the queue.");
      } else {
        out.push("The median wait to reach the till goes from " + f1(qa) + " to " + f1(qb) + " minutes.");
      }
    }
    var e = s.energy;
    if (e && e.warm_person_min !== null) {
      var text = e.zone_closed_hours !== null && e.zone_closed_hours > 0
        ? "Lancar closes Seating B for a median of " + f1(e.zone_closed_hours) + " hours a day. "
        : "";
      text += "People spend a median of " + f0(e.warm_person_min) + " person-minutes a day in a zone " +
              (e.warm_above_c !== null ? "above " + fAuto(e.warm_above_c) + " °C" : "that is too warm") +
              (e.warm_person_min_baseline !== null ? ", against " + f0(e.warm_person_min_baseline) + " with every unit on" : "") + ".";
      if (e.more_walkout_days !== null && e.more_walkout_days > 0) {
        text += " On " + e.more_walkout_days + (e.days ? " of " + e.days : "") + " days the energy rules also had more walk-outs than leaving every unit on.";
      }
      out.push(text);
    }
    return out;
  }

  // The whole pane. opts.replay: show the replay button. opts.plotWidth: drawn width of the plot.
  function paneHTML(summary, opts) {
    var s = summary || summarize(null, null), o = opts || {};
    var html = '<div class="pf-head"><h2>What changed, measured</h2><span class="tag tag-sim">SIMULATED</span></div>';
    if (!s.loaded) {
      return html + '<p class="note pf-missing">The results file did not load, so there are no measured results to show.</p>';
    }
    if (!s.scenario) {
      return html + '<p class="note pf-missing">The results file loaded but has no runs for its headline scenario.</p>';
    }
    var n = s.runs_per_arm, e = s.energy;
    var each = n ? "median of " + n + " mornings" : "median";

    html += '<div class="pf-figs">';
    html += figure("Walk-outs per morning rush", med(s, WITHOUT, "walkouts") === null ? null : fAuto(med(s, WITHOUT, "walkouts")),
                   med(s, WITH, "walkouts") === null ? null : fAuto(med(s, WITH, "walkouts")), "people", each);
    var dt = s.dirty_tables;
    // The unit is in the label: "table-minutes" after the number does not fit a third of the pane.
    html += figure("Table-minutes left dirty", med(s, WITHOUT, "dirty_table_min") === null ? null : f0(med(s, WITHOUT, "dirty_table_min")),
                   med(s, WITH, "dirty_table_min") === null ? null : f0(med(s, WITH, "dirty_table_min")), "",
                   "per morning rush, " + each + (dt ? ", lower in " + dt.better : ""));
    if (e && e.baseline_kwh !== null && e.lancar_kwh !== null) {
      var sub = (e.saved_pct !== null ? f1(e.saved_pct) + "% less" : "") +
                (e.saved_pct_min !== null && e.saved_pct_max !== null ? " (" + f1(e.saved_pct_min) + " to " + f1(e.saved_pct_max) + "%)" : "") +
                (e.saved_pct !== null ? ", " : "") + "median of " + (e.days ? e.days + " " : "") + "separate whole-day runs";
      html += figure("Air-conditioning per day", f1(e.baseline_kwh), f1(e.lancar_kwh), "kWh", sub);
    } else {
      html += '<div class="pf-fig"><div class="pf-fig-label">Air-conditioning per day</div><div class="pf-fig-sub">The energy results file did not load.</div></div>';
    }
    html += "</div>";

    var wk = s.walkouts;
    if (wk) {
      html += '<p class="pf-say">Walk-outs: better in ' + wk.better + " of " + wk.total + " mornings, worse in " + wk.worse +
              (wk.same ? ", no change in " + wk.same : "") + ".</p>";
    }

    html += '<h3 class="pf-sub">Walk-outs on each of the ' + (n || "") + (n ? " " : "") + "mornings</h3>";
    html += '<div class="pf-plot" data-pf="plot">' + plotSVG(s, o.plotWidth) + "</div>";
    html += '<p class="pf-plot-note" data-pf="plotnote">From the stored results file.</p>';

    html += '<h3 class="pf-sub">How to check it</h3><p class="pf-text">';
    html += "Each morning (a seed) is one fixed list of customers with the same crew, run once without Lancar and once with live alerts, so the only difference is what Lancar does. ";
    html += "This is repeated on " + (n ? n + " different" : "different") + " mornings.";
    if (s.ack_delay_s !== null) {
      html += " The crew is assumed to tap On it " + count(s.ack_delay_s, "second") +
              " after an alert; that is an assumption until it is timed on a real phone.";
    }
    html += "</p>";
    if (o.replay) {
      html += '<div class="pf-replay"><button type="button" class="btn pf-replay-btn" data-pf="replay">Replay the ' + (n ? n + " " : "") +
              'mornings in this browser</button><span class="pf-status" data-pf="status" aria-live="polite"></span></div>';
    }

    var costs = costItems(s);
    if (costs.length) {
      html += '<h3 class="pf-sub">What it costs, and what did not improve</h3><ul class="pf-costs">';
      costs.forEach(function (c) { html += "<li>" + esc(c) + "</li>"; });
      html += "</ul>";
    }
    html += '<p class="pf-foot"><a href="../results/how-measured.md">How this was measured</a></p>';
    return html;
  }

  /* ---------- replay (the same runs as web/tests/run-before-after.js) ---------- */

  // The parameters for the in-browser replay, or null when something it needs is missing.
  function replayPlan(beforeAfter, forecast, runs) {
    if (!runs || typeof runs.runOne !== "function" || !forecast || !arr(forecast.rows).length) return null;
    var key = beforeAfter && beforeAfter.headline, parsed = parseKey(key);
    if (!parsed) return null;
    var rateCurve = forecast.rows.filter(function (r) { return r && r.date === REPLAY.date && r.scenario === REPLAY.forecast_scenario; });
    if (!rateCurve.length) return null;
    var arms = {};
    arr(runs.ARMS).forEach(function (a) { if (a && (a.id === WITHOUT || a.id === WITH)) arms[a.id] = a; });
    if (!arms[WITHOUT] || !arms[WITH]) return null;
    var sc = beforeAfter.scenarios && beforeAfter.scenarios[key];
    var seeds = arr(sc && sc.runs && sc.runs[WITHOUT]).map(function (m) { return m && m.seed; }).filter(function (x) { return num(x) !== null; });
    if (!seeds.length) for (var i = 1; i <= REPLAY.seeds; i++) seeds.push(i);
    return {
      scenario_key: key,
      scenario: parsed.name === "normal_day" ? undefined : parsed.name, // compare() names an unset scenario "normal_day"
      rounds: parsed.rounds,
      ack_delay_s: num(beforeAfter.ack_delay_s) === null ? undefined : beforeAfter.ack_delay_s,
      minutes: REPLAY.minutes,
      rate_curve: rateCurve,
      seeds: seeds,
      arms: arms
    };
  }

  // One seed, both arms. The script passes no start time, so the sim starts at its own default.
  function replaySeed(runs, plan, seed) {
    var out = {};
    [WITHOUT, WITH].forEach(function (id) {
      var arm = plan.arms[id];
      var m = runs.runOne({ seed: seed, minutes: plan.minutes, scenario: plan.scenario, plan: arm.plan, alerts: arm.alerts,
        ackDelayS: plan.ack_delay_s, rateCurve: plan.rate_curve, startS: undefined, rounds: plan.rounds });
      m.seed = seed;
      out[id] = m;
    });
    return out;
  }

  // done: { without_lancar: [runs], alerts_only: [runs] } -> the same shape as before-after.json
  function resultsFrom(plan, done) {
    var sc = { runs: {} }, out = { source: "simulated", headline: plan.scenario_key, ack_delay_s: plan.ack_delay_s, scenarios: {} };
    sc.runs[WITHOUT] = arr(done && done[WITHOUT]);
    sc.runs[WITH] = arr(done && done[WITH]);
    out.scenarios[plan.scenario_key] = sc;
    return out;
  }

  // Replayed runs against the stored summary. Returns { same, runs_match, diffs, replayed, text }.
  function compareReplay(stored, plan, done) {
    var replayed = summarize(resultsFrom(plan, done), null), diffs = [];
    function medians(k) {
      [WITHOUT, WITH].forEach(function (arm) {
        var a = med(stored, arm, k), b = med(replayed, arm, k);
        if (a !== b) diffs.push("median " + METRIC_LABEL[k] + " " + ARM_LABEL[arm] + " " + (b === null ? "missing" : b) + " here, " + (a === null ? "missing" : a) + " in the file");
      });
    }
    medians("walkouts");
    var sw = stored && stored.walkouts, rw = replayed.walkouts;
    if (!sw || !rw || sw.better !== rw.better || sw.worse !== rw.worse || sw.total !== rw.total) {
      diffs.push("walk-outs " + (rw ? "better in " + rw.better + " of " + rw.total + " mornings and worse in " + rw.worse : "missing") + " here, against " +
                 (sw ? sw.better + " and " + sw.worse : "nothing") + " in the file");
    }
    METRICS.slice(1).forEach(medians);
    var sp = arr(stored && stored.pairs), rp = arr(replayed.pairs);
    var mornings = sp.length === rp.length ? sp.filter(function (p, i) {
      return rp[i].seed !== p.seed || rp[i].without !== p.without || rp[i].with !== p.with;
    }).length : null;
    var runsMatch = sp.length > 0 && mornings === 0;
    var a = med(replayed, WITHOUT, "walkouts"), b = med(replayed, WITH, "walkouts");
    var text = diffs.length
      ? "Differs from the stored file: " + diffs.slice(0, 3).join("; ") + (diffs.length > 3 ? "; and " + (diffs.length - 3) + (diffs.length === 4 ? " more difference" : " more differences") : "") +
        ". The simulation or its inputs changed after the file was written."
      : "Same result as the stored file: a median of " + fAuto(a) + " walk-outs without Lancar and " + fAuto(b) + " with it, better in " +
        rw.better + " of " + rw.total + " mornings, worse in " + rw.worse + "." +
        (runsMatch ? " Walk-outs match the stored file on every morning." :
         mornings ? " Walk-outs differ on " + mornings + " of " + sp.length + " mornings; the medians and counts do not change." : "");
    return { same: !diffs.length, runs_match: runsMatch, diffs: diffs, replayed: replayed, text: text };
  }

  /* ---------- mounting ---------- */

  function mount(root, opts) {
    root.innerHTML = "";
    var o = opts || {};
    var summary = summarize(o.beforeAfter, o.energyDay);
    var plan = o.beforeAfter ? replayPlan(o.beforeAfter, o.forecast, o.runs) : null;
    var host = g.document.createElement("div");
    host.className = "panel pf";
    root.appendChild(host);
    host.innerHTML = paneHTML(summary, { replay: !!plan, plotWidth: PLOT_W });

    var plotEl = host.querySelector('[data-pf="plot"]'), noteEl = host.querySelector('[data-pf="plotnote"]');
    var btn = host.querySelector('[data-pf="replay"]'), statusEl = host.querySelector('[data-pf="status"]');
    var state = { shown: summary, w: 0, timer: null };
    var observer = null;

    function plotWidth() { var w = plotEl ? plotEl.clientWidth : 0; return w > 0 ? w : PLOT_W; }
    function draw(s) {
      if (!plotEl) return;
      state.shown = s;
      state.w = plotWidth();
      plotEl.innerHTML = plotSVG(s, state.w);
    }
    // Redrawn at the new width so the text stays the same size; small changes are ignored.
    function onResize() { if (plotEl && Math.abs(plotWidth() - state.w) >= 8) draw(state.shown); }
    function setStatus(text, kind) {
      if (!statusEl) return;
      statusEl.textContent = text;
      statusEl.className = "pf-status" + (kind ? " pf-status-" + kind : "");
    }

    function startReplay() {
      if (state.timer !== null || !plan) return;
      var done = {}, i = 0, total = plan.seeds.length, t0 = Date.now();
      done[WITHOUT] = [];
      done[WITH] = [];
      btn.disabled = true;
      if (noteEl) noteEl.textContent = "From the replay in this browser.";
      setStatus("0 of " + total + " mornings replayed");
      function partial() {
        var s = summarize(resultsFrom(plan, done), null), bySeed = {};
        arr(s.pairs).forEach(function (p) { bySeed[p.seed] = p; });
        s.pairs = plan.seeds.map(function (seed) { return bySeed[seed] || { seed: seed, without: null, with: null }; });
        s.y_max = Math.max(summary.y_max || 0, s.y_max || 0);
        if (i < total) s.medians = null;
        return s;
      }
      function tick() {
        state.timer = null;
        var r;
        try { r = replaySeed(o.runs, plan, plan.seeds[i]); } catch (err) {
          setStatus("The replay stopped at morning " + plan.seeds[i] + ": " + (err && err.message ? err.message : err), "diff");
          btn.disabled = false;
          return;
        }
        done[WITHOUT].push(r[WITHOUT]);
        done[WITH].push(r[WITH]);
        i++;
        draw(partial());
        if (i < total) {
          setStatus(i + " of " + total + " mornings replayed");
          state.timer = g.setTimeout(tick, 0);
          return;
        }
        var cmp = compareReplay(summary, plan, done);
        setStatus(cmp.text + " Took " + ((Date.now() - t0) / 1000).toFixed(1) + " s in this browser.", cmp.same ? "same" : "diff");
        btn.disabled = false;
      }
      state.timer = g.setTimeout(tick, 0);
    }
    function onClick(ev) {
      if (btn && ev.target && (ev.target === btn || btn.contains(ev.target))) startReplay();
    }

    draw(summary);
    host.addEventListener("click", onClick);
    if (typeof g.ResizeObserver === "function" && plotEl) {
      observer = new g.ResizeObserver(onResize);
      observer.observe(plotEl);
    } else if (g.addEventListener) {
      g.addEventListener("resize", onResize);
    }

    return {
      destroy: function () {
        if (state.timer !== null) g.clearTimeout(state.timer);
        state.timer = null;
        if (observer) observer.disconnect();
        else if (g.removeEventListener) g.removeEventListener("resize", onResize);
        host.removeEventListener("click", onClick);
        root.innerHTML = "";
      }
    };
  }

  g.LancarProof = {
    summarize: summarize,
    headline: headline,
    plotSVG: plotSVG,
    paneHTML: paneHTML,
    replayPlan: replayPlan,
    replaySeed: replaySeed,
    compareReplay: compareReplay,
    mount: mount
  };
})(typeof window !== "undefined" ? window : globalThis);
