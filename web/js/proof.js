/* Results pane: what changed with Lancar in the simulation, and a way to check it in the browser.
   One global: LancarProof. Pure functions work in node; the DOM is touched only in mount. */
(function (g) {
  "use strict";

  var WITHOUT = "without_lancar";
  var WITH = "alerts_only";
  var COP = "crew_order_point";
  var HOLDOUT = "holdout_seeds_61_90";
  var METRICS = ["lost", "turned_away", "walkouts", "served", "dirty_table_min", "drink_min_avg", "wait_min_avg"];
  // The fixed inputs of web/tests/run-before-after.js. Scenario, crew habit, ack delay and seeds come from the file.
  var REPLAY = { minutes: 180, date: "2026-12-09", forecast_scenario: "base" };
  var PLOT_W = 640, PLOT_MIN_W = 280, PLOT_MAX_W = 1200;
  var ARM_LABEL = { without_lancar: "without Lancar", alerts_only: "with Lancar" };
  var METRIC_LABEL = {
    lost: "customers lost", turned_away: "did not join the queue", walkouts: "left with no seat",
    served: "drinks served", dirty_table_min: "dirty table-minutes", drink_min_avg: "drink wait", wait_min_avg: "queue wait"
  };

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function arr(v) { return Object.prototype.toString.call(v) === "[object Array]" ? v : []; }
  function f1(x) { return x === null ? "?" : x.toFixed(1); }
  function f0(x) { return x === null ? "?" : String(Math.round(x)); }
  // Medians as stored: up to two decimals, no trailing zeros (12.5, 4.55, 7).
  function show(x) { return x === null ? "?" : String(Math.round(x * 100) / 100); }
  function hund(x) { return Math.round(x * 100); } // compare stored two-decimal values as integers, not floats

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

  // The block the pane shows: the hold-out mornings when the file has them, else the headline scenario.
  function pickBlock(ba) {
    var key = typeof ba.headline === "string" ? ba.headline : null;
    var tune = key && ba.scenarios && typeof ba.scenarios === "object" ? ba.scenarios[key] || null : null;
    var ho = ba[HOLDOUT];
    if (ho && typeof ho === "object" && (ho.summary || ho.runs)) return { kind: "holdout", block: ho, tune: tune, key: key };
    if (tune && typeof tune === "object") return { kind: "headline", block: tune, tune: null, key: key };
    return null;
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

  // better = fewer, except for drinks served, where more is better (as in runs.js).
  function tally(pairs, key, storedBetter) {
    var better = 0, worse = 0, same = 0, worseSeeds = [], up = key === "served";
    pairs.forEach(function (p) {
      var a = num(p.a[key]), b = num(p.b[key]);
      if (a === null || b === null) return;
      if (up ? b > a : b < a) better++;
      else if (b === a) same++;
      else { worse++; worseSeeds.push({ seed: p.seed, without: a, with: b }); }
    });
    var total = better + worse + same;
    if (!total) return null;
    var stored = num(storedBetter);
    return { better: better, worse: worse, same: same, total: total, worse_seeds: worseSeeds,
             stored_better: stored, matches_stored: stored === null ? null : stored === better };
  }

  function armMedians(block, arm) {
    var stored = block.summary && block.summary[arm], runs = arr(block.runs && block.runs[arm]), out = {}, any = false;
    METRICS.forEach(function (k) {
      var v = stored && stored[k] ? num(stored[k].median) : null;
      if (v === null && runs.length) v = median(runs.map(function (m) { return m && m[k]; }));
      out[k] = v;
      if (v !== null) any = true;
    });
    return any ? out : null;
  }

  function seedRange(block, fallbackKey) {
    var seeds = arr(block && block.runs && block.runs[WITHOUT]).map(function (m) { return m && num(m.seed); }).filter(function (x) { return x !== null; });
    if (seeds.length) return [Math.min.apply(null, seeds), Math.max.apply(null, seeds)];
    var m = /seeds_(\d+)_(\d+)/.exec(fallbackKey || "");
    return m ? [Number(m[1]), Number(m[2])] : null;
  }

  // The queue length at which a newcomer does not join, read from the file's own wording.
  function balkAt(ba) {
    var texts = [ba.metrics && ba.metrics.turned_away].concat(arr(ba.assumptions));
    for (var i = 0; i < texts.length; i++) {
      var m = typeof texts[i] === "string" ? /(\d+) or more (?:people )?(?:are )?queueing/.exec(texts[i]) : null;
      if (m) return Number(m[1]);
    }
    return null;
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
      loaded: false, source: null, scenario: null, scenario_name: null, rounds: null, dataset: null, seeds: null,
      tune_seeds: null, tune_lost: null, ack_delay_s: null, balk_at: null, runs_per_arm: null, medians: null,
      lost: null, walkouts: null, drink: null, served: null, dirty_tables: null, pairs: null, y_max: null, energy: null
    };
    var ba = beforeAfter && typeof beforeAfter === "object" ? beforeAfter : null;
    if (ba) {
      out.loaded = true;
      out.source = typeof ba.source === "string" ? ba.source : null;
      out.ack_delay_s = num(ba.ack_delay_s);
      out.balk_at = balkAt(ba);
      var pick = pickBlock(ba), parsed = parseKey(ba.headline);
      if (parsed) { out.scenario_name = parsed.name; out.rounds = parsed.rounds; }
      if (pick) {
        var block = pick.block;
        out.scenario = pick.key;
        out.dataset = pick.kind;
        out.seeds = seedRange(block, pick.kind === "holdout" ? HOLDOUT : null);
        if (pick.tune) {
          out.tune_seeds = seedRange(pick.tune, null);
          var ta = armMedians(pick.tune, WITHOUT), tb = armMedians(pick.tune, WITH);
          if (ta && tb && ta.lost !== null && tb.lost !== null) out.tune_lost = { without: ta.lost, with: tb.lost };
        }
        var runs = block.runs && typeof block.runs === "object" ? block.runs : {};
        var a = armMedians(block, WITHOUT), b = armMedians(block, WITH), c = armMedians(block, COP);
        if (a || b) {
          out.medians = {};
          out.medians[WITHOUT] = a;
          out.medians[WITH] = b;
          out.medians[COP] = c;
        }
        var pairs = matched(arr(runs[WITHOUT]), arr(runs[WITH]));
        var stored = block.seeds_better_than_without && block.seeds_better_than_without[WITH];
        out.lost = tally(pairs, "lost", stored && stored.lost);
        out.walkouts = tally(pairs, "walkouts", stored && stored.walkouts);
        out.drink = tally(pairs, "drink_min_avg", stored && stored.drink_min_avg);
        out.served = tally(pairs, "served", stored && stored.served);
        out.dirty_tables = tally(pairs, "dirty_table_min", stored && stored.dirty_table_min);
        if (pairs.length) {
          out.runs_per_arm = pairs.length;
          out.pairs = pairs.map(function (p) { return { seed: p.seed, without: num(p.a.lost), with: num(p.b.lost) }; });
          out.y_max = out.pairs.reduce(function (mx, p) { return Math.max(mx, p.without || 0, p.with || 0); }, 0);
        }
      }
    }
    out.energy = energySummary(energyDay);
    return out;
  }

  function med(s, arm, k) { return s && s.medians && s.medians[arm] ? num(s.medians[arm][k]) : null; }
  function range(seeds) { return seeds ? seeds[0] + " to " + seeds[1] : null; }

  // One plain sentence about customers lost, for use elsewhere on the page. Empty when the numbers are missing.
  function headline(summary) {
    var a = med(summary, WITHOUT, "lost"), b = med(summary, WITH, "lost");
    if (a === null || b === null) return "";
    var where = summary.dataset === "holdout" && summary.seeds ? "On hold-out mornings " + range(summary.seeds) :
      summary.seeds ? "On mornings " + range(summary.seeds) : "On the simulated mornings";
    return where + ", the simulated café lost a median of " + show(a) + " customers without Lancar and " + show(b) + " with it.";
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
    var items = [["wo", "without Lancar"], ["w", "with Lancar"]];
    if (worse.length) items.push(["worse", "more customers lost with Lancar"]);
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

    s += '<text class="pf-lab" x="0" y="' + (top - 12) + '">customers lost per morning</text>';
    for (var t = 0; t <= yMax; t += step) {
      s += '<line class="' + (t === 0 ? "pf-axis" : "pf-grid") + '" x1="' + x0 + '" x2="' + x1 + '" y1="' + y(t) + '" y2="' + y(t) + '"/>';
      s += '<text class="pf-ylab" x="' + (x0 - 6) + '" y="' + (y(t) + 4) + '">' + t + "</text>";
    }

    var n = pairs.length, colW = (x1 - x0) / n;
    var rO = Math.max(2, Math.min(5, colW * 0.32)), rI = Math.round(rO * 0.65 * 10) / 10;
    var labelGap = 15, xs = [], placed = [], labelled = {};
    pairs.forEach(function (p, i) { xs.push(Math.round((x0 + colW * (i + 0.5)) * 10) / 10); });
    function isWorseAt(i) { var p = pairs[i]; return p.without !== null && p.with !== null && p.with > p.without; }
    // seed labels: mornings where Lancar did worse first, then the first and every fifth, never closer than one label
    pairs.map(function (p, i) { return { i: i, rank: isWorseAt(i) ? 0 : (i === 0 || p.seed % 5 === 0) ? 1 : colW >= 17 ? 2 : 3 }; })
      .filter(function (c) { return c.rank < 3; })
      .sort(function (a, b) { return a.rank - b.rank || a.i - b.i; })
      .forEach(function (c) {
        if (placed.every(function (x) { return Math.abs(x - xs[c.i]) >= labelGap; })) { placed.push(xs[c.i]); labelled[c.i] = true; }
      });
    pairs.forEach(function (p, i) {
      var cx = xs[i], isWorse = isWorseAt(i);
      s += '<g class="pf-seed" data-seed="' + esc(p.seed) + '">';
      if (p.without !== null && p.with !== null && p.with !== p.without) {
        s += '<line class="' + (isWorse ? "pf-pair pf-pair-worse" : "pf-pair") + '" x1="' + cx + '" x2="' + cx + '" y1="' + y(p.without) + '" y2="' + y(p.with) + '"/>';
      }
      if (p.without !== null) s += '<circle class="pf-dot-wo" cx="' + cx + '" cy="' + y(p.without) + '" r="' + rO + '"/>';
      if (p.with !== null) s += '<circle class="pf-dot-w" cx="' + cx + '" cy="' + y(p.with) + '" r="' + rI + '"/>';
      if (labelled[i]) {
        s += '<text class="' + (isWorse ? "pf-seedlab pf-seedlab-worse" : "pf-seedlab") + '" x="' + cx + '" y="' + (base + 16) + '">' + esc(p.seed) + "</text>";
      }
      s += "</g>";
    });
    s += '<text class="pf-lab pf-mid" x="' + Math.round((x0 + x1) / 2) + '" y="' + (base + 36) + '">morning (seed)</text>';

    // median ticks, right of the plot
    var ma = med(summary, WITHOUT, "lost"), mb = med(summary, WITH, "lost");
    if (ma !== null || mb !== null) {
      var tx = x1 + 10, tw = narrow ? 14 : 20;
      s += '<text class="pf-lab pf-mid" x="' + Math.round((tx + W) / 2) + '" y="' + (top - 12) + '">median</text>';
      if (ma !== null) s += '<line class="pf-med-wo" x1="' + tx + '" x2="' + (tx + tw) + '" y1="' + y(ma) + '" y2="' + y(ma) + '"/>';
      if (mb !== null) s += '<line class="pf-med-w" x1="' + tx + '" x2="' + (tx + tw) + '" y1="' + y(mb) + '" y2="' + y(mb) + '"/>';
      if (ma !== null) s += '<text class="pf-medlab" x="' + (tx + tw + 4) + '" y="' + (y(ma) + 4) + '">' + show(ma) + "</text>";
      if (mb !== null && mb !== ma) s += '<text class="pf-medlab pf-medlab-w" x="' + (tx + tw + 4) + '" y="' + (y(mb) + 4) + '">' + show(mb) + "</text>";
    }

    var label = "Customers lost on each of " + n + " simulated mornings, without Lancar and with Lancar" +
      (worse.length ? ". More customers lost with Lancar on morning " + worse.map(function (p) { return p.seed; }).join(", ") : "") + ".";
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
  function pairText(s, k) {
    var a = med(s, WITHOUT, k), b = med(s, WITH, k);
    return a === null || b === null ? null : show(a) + " → " + show(b);
  }
  function change(a, b, what, unit) {
    if (hund(b) === hund(a)) return what + " stays at " + show(a) + " " + unit + ".";
    return what + " goes from " + show(a) + " to " + show(b) + " " + unit + ".";
  }

  function costItems(s) {
    var out = [], n = s.runs_per_arm;
    var da = med(s, WITHOUT, "drink_min_avg"), db = med(s, WITH, "drink_min_avg");
    if (da !== null && db !== null) {
      if (hund(db) > hund(da)) {
        out.push("Drinks take longer with Lancar: the median wait for a drink goes from " + show(da) + " to " + show(db) + " minutes" +
                 (s.drink ? ", and the wait was longer on " + s.drink.worse + " of " + s.drink.total + " mornings." : "."));
      } else {
        out.push(change(da, db, "The median wait for a drink", "minutes"));
      }
    }
    var qa = med(s, WITHOUT, "wait_min_avg"), qb = med(s, WITH, "wait_min_avg");
    if (qa !== null && qb !== null) out.push(change(qa, qb, "The median wait to reach the till", "minutes"));
    var wa = med(s, WITHOUT, "walkouts"), wb = med(s, WITH, "walkouts"), wk = s.walkouts;
    if (wa !== null && wb !== null) {
      var counts = wk ? ", fewer on " + wk.better + " of " + wk.total + " mornings and more on " + wk.worse : "";
      out.push(hund(wb) >= hund(wa)
        ? "Lancar does not reduce the number who left with no seat: the median is " + show(wa) + " without and " + show(wb) + " with" + counts + "."
        : "The number who left with no seat falls from " + show(wa) + " to " + show(wb) + " (median)" + counts + ".");
    }
    if (s.balk_at !== null) {
      out.push("Customers lost depends on one assumption we set by hand: a customer who finds " + s.balk_at + " or more people queueing does not join.");
    }
    var e = s.energy;
    if (e && e.warm_person_min !== null) {
      // While the energy owner's engine runs the AC, Seating B is never closed to customers, so this line is left out.
      var engineMode = typeof window !== "undefined" && window.LancarEnergy && window.LancarEnergy.ENGINE_MODE;
      var text = e.zone_closed_hours !== null && e.zone_closed_hours > 0 && !engineMode
        ? "Lancar closes Seating B for a median of " + f1(e.zone_closed_hours) + " hours a day. "
        : "";
      text += "Between them, people spend a median of " + f0(e.warm_person_min) + " minutes a day in a zone " +
              (e.warm_above_c !== null ? "above " + show(e.warm_above_c) + " °C" : "that is too warm") +
              (e.warm_person_min_baseline !== null ? ", against " + f0(e.warm_person_min_baseline) + " with all units on" : "") + ".";
      if (e.more_walkout_days !== null && e.more_walkout_days > 0) {
        text += " On " + e.more_walkout_days + (e.days ? " of " + e.days : "") + " days more customers walked out under the energy rules than with all units on.";
      }
      out.push(text);
    }
    return out;
  }

  // The crew that takes orders along the queue by itself, beside Lancar. Every clause comes from a comparison.
  function crewOrderPoint(s) {
    var sc = med(s, COP, "served"), sl = med(s, WITH, "served"), lc = med(s, COP, "lost"), ll = med(s, WITH, "lost");
    if (sc === null || sl === null || lc === null || ll === null) return "";
    var close = Math.abs(sc - sl) <= 0.05 * sl;
    var text = "Without Lancar, a crew that takes orders along the queue by itself serves " +
      (close ? "about as many drinks" : (sc > sl ? "more drinks" : "fewer drinks")) + " (" + show(sc) + " against " + show(sl) + " with Lancar) and loses " +
      (hund(lc) > hund(ll) ? "more" : hund(lc) < hund(ll) ? "fewer" : "as many") + " customers (" + show(lc) + " against " + show(ll) + ").";
    var wc = med(s, COP, "walkouts"), wl = med(s, WITH, "walkouts"), dc = med(s, COP, "dirty_table_min"), dl = med(s, WITH, "dirty_table_min");
    if (wc !== null && wl !== null && dc !== null && dl !== null && wc > wl && dc > dl) {
      text += " Its tables stay dirty for " + f0(dc) + " table-minutes against " + f0(dl) + ", and " + show(wc) +
              " of its customers leave with no seat, against " + show(wl) + " with Lancar.";
    }
    return text;
  }

  // The whole pane. opts.replay: show the replay button. opts.plotWidth: drawn width of the plot.
  function paneHTML(summary, opts) {
    var s = summary || summarize(null, null), o = opts || {};
    var html = '<div class="pf-head"><h2>With and without Lancar</h2><span class="tag tag-sim">SIMULATED</span></div>';
    if (!s.loaded) {
      return html + '<p class="note pf-missing">The results file did not load, so the pane has no results to show.</p>';
    }
    if (!s.scenario) {
      return html + '<p class="note pf-missing">The results file loaded but has no runs for its headline scenario.</p>';
    }
    var n = s.runs_per_arm, e = s.energy, seeds = range(s.seeds);

    if (s.dataset === "holdout" && s.tune_seeds && seeds) {
      html += '<p class="pf-say">We chose the alert settings on mornings ' + range(s.tune_seeds) + ", then ran them once on mornings " + seeds +
              ". These are the " + seeds + " results. The table rule\u2019s one forecast setting was chosen on its own, on mornings 2001 to 2300." +
              (s.tune_lost ? " On mornings " + range(s.tune_seeds) + " the median was " + show(s.tune_lost.without) + " customers lost without Lancar and " +
                show(s.tune_lost.with) + " with it." : "") + "</p>";
    } else if (seeds) {
      html += '<p class="pf-say">These are the results for mornings ' + seeds + ".</p>";
    }

    html += '<div class="pf-figs">';
    var parts = [];
    if (pairText(s, "turned_away")) parts.push("did not join the queue " + pairText(s, "turned_away"));
    if (pairText(s, "walkouts")) parts.push("left with no seat " + pairText(s, "walkouts"));
    html += figure("Customers lost per rush morning", med(s, WITHOUT, "lost") === null ? null : show(med(s, WITHOUT, "lost")),
                   med(s, WITH, "lost") === null ? null : show(med(s, WITH, "lost")), "people",
                   parts.length ? "Medians: " + parts.join(", ") : "median");
    html += figure("Drinks served per rush morning", med(s, WITHOUT, "served") === null ? null : show(med(s, WITHOUT, "served")),
                   med(s, WITH, "served") === null ? null : show(med(s, WITH, "served")), "drinks",
                   "median" + (s.served ? ", more on " + s.served.better + " of " + s.served.total + " mornings" : ""));
    // The unit is in the label: "table-minutes" after the number does not fit beside it.
    html += figure("Table-minutes left dirty", med(s, WITHOUT, "dirty_table_min") === null ? null : f0(med(s, WITHOUT, "dirty_table_min")),
                   med(s, WITH, "dirty_table_min") === null ? null : f0(med(s, WITH, "dirty_table_min")), "",
                   "per rush morning, median" + (s.dirty_tables ? ", lower on " + s.dirty_tables.better + " of " + s.dirty_tables.total + " mornings" : ""));
    if (e && e.baseline_kwh !== null && e.lancar_kwh !== null) {
      var sub = (e.saved_pct !== null ? f1(e.saved_pct) + "% less" : "") +
                (e.saved_pct_min !== null && e.saved_pct_max !== null ? " (lowest " + f1(e.saved_pct_min) + "%, highest " + f1(e.saved_pct_max) + "%)" : "") +
                (e.saved_pct !== null ? ", " : "") + "median of " + (e.days ? e.days + " " : "") + "separate whole-day runs";
      html += figure("Air-conditioning per day", f1(e.baseline_kwh), f1(e.lancar_kwh), "kWh", sub);
    } else {
      html += '<div class="pf-fig"><div class="pf-fig-label">Air-conditioning per day</div><div class="pf-fig-sub">The energy results file did not load.</div></div>';
    }
    html += "</div>";

    var lt = s.lost;
    if (lt) {
      html += '<p class="pf-say">Customers lost: lower with Lancar on ' + lt.better + " of " + lt.total + " mornings, higher on " + lt.worse +
              ", the same on " + lt.same + ".</p>";
    }

    html += '<h3 class="pf-sub">Customers lost on each of the ' + (n ? n + " " : "") + "mornings</h3>";
    html += '<div class="pf-plot" data-pf="plot">' + plotSVG(s, o.plotWidth) + "</div>";
    html += '<p class="pf-plot-note" data-pf="plotnote">From the stored results file.</p>';

    html += '<h3 class="pf-sub">Check it in this browser</h3><p class="pf-text">';
    html += "Each morning (a seed) is one fixed list of customers and one crew. The simulator runs each morning twice, once without Lancar and once with its live alerts on the same roster, so the alerts are the one difference.";
    if (s.ack_delay_s !== null) {
      html += " We assume the crew taps On it " + show(s.ack_delay_s) + (s.ack_delay_s === 1 ? " second" : " seconds") +
              " after an alert, until someone times it on a real phone.";
    }
    html += "</p>";
    if (o.replay) {
      html += '<div class="pf-replay"><button type="button" class="btn pf-replay-btn" data-pf="replay">Replay ' + (seeds ? "mornings " + seeds : "the mornings") +
              ' in this browser</button><span class="pf-status" data-pf="status" aria-live="polite"></span></div>';
    }

    var costs = costItems(s);
    if (costs.length) {
      html += '<h3 class="pf-sub">The trade-off, and what did not improve</h3><ul class="pf-costs">';
      costs.forEach(function (c) { html += "<li>" + esc(c) + "</li>"; });
      html += "</ul>";
    }
    var cop = crewOrderPoint(s);
    if (cop) html += '<h3 class="pf-sub">A crew that takes orders along the queue by itself</h3><p class="pf-text">' + esc(cop) + "</p>";
    html += '<p class="pf-foot"><a href="https://github.com/mmuazhr/lancar/blob/main/results/how-measured.md">Method and assumptions</a></p>';
    return html;
  }

  /* ---------- replay (the same runs as web/tests/run-before-after.js) ---------- */

  // The parameters for the in-browser replay of the mornings the pane shows, or null when something is missing.
  function replayPlan(beforeAfter, forecast, runs) {
    if (!runs || typeof runs.runOne !== "function" || !forecast || !arr(forecast.rows).length) return null;
    if (!beforeAfter || typeof beforeAfter !== "object") return null;
    var key = beforeAfter.headline, parsed = parseKey(key), pick = pickBlock(beforeAfter);
    if (!parsed || !pick) return null;
    var rateCurve = forecast.rows.filter(function (r) { return r && r.date === REPLAY.date && r.scenario === REPLAY.forecast_scenario; });
    if (!rateCurve.length) return null;
    var arms = {};
    arr(runs.ARMS).forEach(function (a) { if (a && (a.id === WITHOUT || a.id === WITH)) arms[a.id] = a; });
    if (!arms[WITHOUT] || !arms[WITH]) return null;
    var seeds = arr(pick.block.runs && pick.block.runs[WITHOUT]).map(function (m) { return m && m.seed; }).filter(function (x) { return num(x) !== null; });
    if (!seeds.length) return null;
    return {
      scenario_key: key,
      dataset: pick.kind,
      scenario: parsed.name === "normal_day" ? undefined : parsed.name, // compare() names an unset scenario "normal_day"
      rounds: parsed.rounds,
      ack_delay_s: num(beforeAfter.ack_delay_s) === null ? undefined : beforeAfter.ack_delay_s,
      minutes: REPLAY.minutes,
      rate_curve: rateCurve,
      seeds: seeds,
      arms: arms
    };
  }

  // One seed, both arms, with the options compare() passes. The script sets no start time and no predictive mode.
  function replaySeed(runs, plan, seed) {
    var out = {};
    [WITHOUT, WITH].forEach(function (id) {
      var arm = plan.arms[id];
      var m = runs.runOne({ seed: seed, minutes: plan.minutes, scenario: plan.scenario, plan: arm.plan, alerts: arm.alerts,
        ackDelayS: plan.ack_delay_s, rateCurve: plan.rate_curve, startS: undefined, rounds: plan.rounds,
        predictive: undefined, roundOrders: arm.roundOrders });
      m.seed = seed;
      out[id] = m;
    });
    return out;
  }

  // done: { without_lancar: [runs], alerts_only: [runs] } -> the same shape as before-after.json
  function resultsFrom(plan, done) {
    var block = { runs: {} }, out = { source: "simulated", headline: plan.scenario_key, ack_delay_s: plan.ack_delay_s, scenarios: {} };
    block.runs[WITHOUT] = arr(done && done[WITHOUT]);
    block.runs[WITH] = arr(done && done[WITH]);
    if (plan.dataset === "holdout") out[HOLDOUT] = block;
    else out.scenarios[plan.scenario_key] = block;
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
    medians("lost");
    var sl = stored && stored.lost, rl = replayed.lost;
    if (!sl || !rl || sl.better !== rl.better || sl.worse !== rl.worse || sl.total !== rl.total) {
      diffs.push("customers lost " + (rl ? "lower on " + rl.better + " of " + rl.total + " mornings and higher on " + rl.worse : "missing") + " here, against " +
                 (sl ? sl.better + " and " + sl.worse : "nothing") + " in the file");
    }
    METRICS.slice(1).forEach(medians);
    var sp = arr(stored && stored.pairs), rp = arr(replayed.pairs);
    var mornings = sp.length === rp.length ? sp.filter(function (p, i) {
      return rp[i].seed !== p.seed || rp[i].without !== p.without || rp[i].with !== p.with;
    }).length : null;
    var runsMatch = sp.length > 0 && mornings === 0;
    var a = med(replayed, WITHOUT, "lost"), b = med(replayed, WITH, "lost");
    var text = diffs.length
      ? "Differs from the stored file: " + diffs.slice(0, 3).join("; ") + (diffs.length > 3 ? "; and " + (diffs.length - 3) + (diffs.length === 4 ? " more difference" : " more differences") : "") +
        ". Someone changed the simulation or its inputs after the file was written."
      : "Same result as the stored file: a median of " + show(a) + " customers lost without Lancar and " + show(b) + " with it, lower on " +
        rl.better + " of " + rl.total + " mornings, higher on " + rl.worse + "." +
        (runsMatch ? " Customers lost match the stored file on all " + sp.length + " mornings." :
         mornings ? " Customers lost differ on " + mornings + " of " + sp.length + " mornings; the medians and counts do not change." : "");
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
        setStatus(cmp.text + " The replay took " + ((Date.now() - t0) / 1000).toFixed(1) + " s in this browser.", cmp.same ? "same" : "diff");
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
