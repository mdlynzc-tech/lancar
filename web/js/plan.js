/* Plan-ahead tab: forecast bars, roster table, summary and approval.
   One global: LancarPlan. Pure functions work in node; the DOM is touched only in mount. */
(function (g) {
  "use strict";

  var RUSH = 35; // orders in an hour that count as a rush
  var SCENARIOS = [{ id: "base", label: "Normal day" }, { id: "mall_event", label: "Mall event" }];
  var WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function byHour(a, b) { return a.hour - b.hour; }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function hh(hour) { return pad(hour) + ":00"; }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : 0; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : (many || one + "s")); }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }
  function round1(x) { return Math.round(x * 10) / 10; }

  /* ---------- pure functions ---------- */

  function rowsFor(forecast, date, scenario) {
    var rows = (forecast && forecast.rows) || [];
    return rows.filter(function (r) { return r.date === date && r.scenario === scenario; })
               .slice().sort(byHour);
  }

  // All forecast days, oldest first.
  function dates(forecast) {
    var seen = {}, out = [];
    ((forecast && forecast.rows) || []).forEach(function (r) {
      if (!seen[r.date]) { seen[r.date] = true; out.push(r.date); }
    });
    return out.sort();
  }

  // The roster covers the first forecast day only.
  function rosterDate(forecast) {
    var d = dates(forecast);
    return d.length ? d[0] : null;
  }

  // Best run of two consecutive hours. `to` is the hour the window ends.
  function busiest(rows) {
    var rs = (rows || []).filter(function (r) { return typeof r.orders === "number"; }).slice().sort(byHour);
    if (!rs.length) return null;
    var i, best = null;
    for (i = 0; i < rs.length - 1; i++) {
      if (rs[i + 1].hour !== rs[i].hour + 1) continue;
      var sum = rs[i].orders + rs[i + 1].orders;
      if (!best || sum > best.orders) best = { from: rs[i].hour, to: rs[i].hour + 2, orders: sum };
    }
    if (best) return best;
    return { from: rs[0].hour, to: rs[0].hour + 1, orders: rs[0].orders };
  }

  // The hours drawn as rush bars on the chart, in words: "08:00\u201310:00 and 12:00\u201313:00".
  function rushText(rows) {
    var rs = (rows || []).filter(function (r) { return typeof r.orders === "number" && r.orders >= RUSH; }).slice().sort(byHour);
    if (!rs.length) return "No hour reaches the rush level of " + RUSH + " orders.";
    var spans = [], i;
    for (i = 0; i < rs.length; i++) {
      var last = spans[spans.length - 1];
      if (last && last.to === rs[i].hour) last.to = rs[i].hour + 1; else spans.push({ from: rs[i].hour, to: rs[i].hour + 1 });
    }
    var parts = spans.map(function (sp) { return hh(sp.from) + "\u2013" + hh(sp.to); });
    var list = parts.length > 1 ? parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1] : parts[0];
    return "Rush hours, at " + RUSH + " orders or more: " + list + ".";
  }

  function rosterSummary(rosterRows) {
    var part = 0, over = 0;
    (rosterRows || []).forEach(function (r) {
      var need = typeof r.part_timers === "number" ? r.part_timers : Math.max(0, num(r.crew_needed) - num(r.crew_planned));
      var extra = typeof r.over_rostered === "number" ? r.over_rostered : Math.max(0, num(r.crew_planned) - num(r.crew_needed));
      part += need;
      over += extra;
    });
    return { part_timer_hours: part, over_rostered_hours: over };
  }

  // Mall event against the normal day, hour by hour. from/to cover the hours that changed.
  function diff(baseRows, eventRows) {
    var base = {}, i, extra = 0, changed = [];
    (baseRows || []).forEach(function (r) { base[r.hour] = num(r.orders); });
    (eventRows || []).forEach(function (r) {
      if (!(r.hour in base)) return;
      var d = num(r.orders) - base[r.hour];
      extra += d;
      if (d !== 0) changed.push(r.hour);
    });
    if (!changed.length) return { extra_orders: extra, from: null, to: null };
    changed.sort(function (a, b) { return a - b; });
    return { extra_orders: extra, from: changed[0], to: changed[changed.length - 1] + 1 };
  }

  // The change column of the roster table.
  function changeFor(r) {
    var need = typeof r.part_timers === "number" ? r.part_timers : Math.max(0, num(r.crew_needed) - num(r.crew_planned));
    var over = typeof r.over_rostered === "number" ? r.over_rostered : Math.max(0, num(r.crew_planned) - num(r.crew_needed));
    if (need > 0) return { text: "+" + plural(need, "part-timer"), kind: "add" };
    if (over > 0) return { text: over + " more than needed", kind: "over" };
    return { text: "no change", kind: "none" };
  }

  // How good the forecast is, in the terms the roster uses. Falls back to the error alone
  // when the report carries no decision test.
  function qualityLine(report) {
    if (!report || !report.model || !report.baseline_last_week) return "";
    var days = report.test_days;
    var wape = Math.round(num(report.model.wape) * 100);
    var base = Math.round(num(report.baseline_last_week.wape) * 100);
    var d = report.decision && report.decision.model, b = report.decision && report.decision.baseline_last_week;
    var error = "hour by hour it is off by " + wape + "% of orders, against " + base + "% for copying the same hour last week";
    if (!d || !b) return "We checked it on the last " + days + " days it never saw: " + error + ".";
    return "We checked it on " + days + " days the model never saw. It flagged " + d.rush_hours_flagged + " of the " + d.rush_hours +
      " rush hours (copying the same hour last week flags " + b.rush_hours_flagged + ") and raised " + d.rush_false_alarms +
      " false alarms. The crew number it leads to was right for " + Math.round(num(d.crew_exact_share) * 100) +
      "% of hours and within one person for " + Math.round(num(d.crew_within_one_share) * 100) + "%. Single hours at one small shop are noisy: " +
      error + ". The roster keeps a spare hand in rush hours for that reason, and live alerts cover the rest.";
  }

  /* ---------- chart (pure: returns an SVG string) ---------- */

  function chartSVG(rows) {
    var W = 660, H = 210, left = 26, right = 62, top = 22, bottom = 26;
    var plotW = W - left - right, plotH = H - top - bottom;
    var rs = rows || [];
    var i, maxV = RUSH;
    rs.forEach(function (r) { maxV = Math.max(maxV, num(r.high), num(r.orders)); });
    var yMax = Math.ceil(maxV / 10) * 10;
    var n = 15, step = plotW / n, barW = Math.min(26, step * 0.55);
    function y(v) { return top + plotH - (Math.min(v, yMax) / yMax) * plotH; }
    var s = '<svg class="pl-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Forecast orders per hour">';
    // rush line
    var ry = y(RUSH);
    s += '<line x1="' + left + '" x2="' + (W - right) + '" y1="' + ry + '" y2="' + ry + '" class="pl-rush-line"/>';
    s += '<text x="' + (W - 2) + '" y="' + (ry - 6) + '" class="pl-chart-lab" style="text-anchor:end">rush: ' + RUSH + " orders an hour</text>";
    s += '<text x="' + (W - 2) + '" y="12" class="pl-chart-lab" style="text-anchor:end">bar: orders expected \u00b7 line: likely low to high</text>';
    for (i = 0; i < n; i++) {
      var r = rs[i];
      var cx = left + step * (i + 0.5);
      if (!r) continue;
      var v = num(r.orders), lo = Math.min(num(r.low), v), hi = Math.max(num(r.high), v);
      var by = y(v), bh = Math.max(1, top + plotH - by);
      s += '<rect x="' + round1(cx - barW / 2) + '" y="' + round1(by) + '" width="' + round1(barW) + '" height="' + round1(bh) + '"' +
           ' class="' + (v >= RUSH ? "pl-bar pl-bar-rush" : "pl-bar pl-bar-quiet") + '"/>';
      s += '<line x1="' + round1(cx) + '" x2="' + round1(cx) + '" y1="' + round1(y(lo)) + '" y2="' + round1(y(hi)) + '" class="pl-range"/>';
      s += '<text x="' + round1(cx) + '" y="' + round1(y(hi) - 4) + '" class="pl-chart-val">' + v + "</text>";
      s += '<text x="' + round1(cx) + '" y="' + (H - 8) + '" class="pl-chart-lab">' + pad(r.hour) + "</text>";
    }
    return s + "</svg>";
  }

  /* ---------- loading ---------- */

  function load(basePath) {
    if (typeof fetch !== "function") return Promise.resolve(null);
    var base = String(basePath || "").replace(/\/+$/, "");
    function get(name) {
      var url = (base ? base + "/" : "") + "data/" + name;
      return fetch(url).then(function (r) {
        if (!r.ok) throw new Error(name + ": " + r.status);
        return r.json();
      });
    }
    return Promise.all([get("forecast.json"), get("roster.json"), get("forecast-report.json")])
      .then(function (parts) { return { forecast: parts[0], roster: parts[1], report: parts[2] }; })
      .catch(function () { return null; });
  }

  /* ---------- mounting ---------- */

  // "stand-in" marks the team's placeholder model: trained and tested for real, on public data.
  function tagFor(source) {
    var text = String(source || "stand-in");
    var cls = text === "simulated" ? "tag-sim" : "tag-standin";
    if (text === "stand-in") text = "trained on public sales data";
    return '<span class="tag ' + cls + '">' + esc(text) + "</span>";
  }

  function dayLabel(date) {
    var d = new Date(date + "T00:00:00");
    if (isNaN(d)) return { wd: "", day: date };
    return { wd: WD[d.getDay()], day: d.getDate() + " " + MON[d.getMonth()] };
  }

  function mount(root, options) {
    root.innerHTML = "";
    var data = options || null;
    if (!data || !data.forecast || !data.forecast.rows || !data.forecast.rows.length) {
      var p = document.createElement("p");
      p.className = "note";
      p.textContent = "Forecast data has not loaded.";
      root.appendChild(p);
      return { destroy: function () {} };
    }
    var forecast = data.forecast, roster = data.roster || { rows: [] }, report = data.report;
    var onApprove = typeof data.onApprove === "function" ? data.onApprove : null;
    var days = dates(forecast);
    var rDate = rosterDate(forecast);
    var state = { date: rDate || days[0], scenario: "base", approved: null };
    var host = document.createElement("div");
    host.className = "panel pl-plan";
    root.appendChild(host);

    function rosterRowsFor(scenario) {
      return (roster.rows || []).filter(function (r) { return r.scenario === scenario; }).slice().sort(byHour);
    }

    function render() {
      var rows = rowsFor(forecast, state.date, state.scenario);
      var baseRows = rowsFor(forecast, state.date, "base");
      var eventRows = rowsFor(forecast, state.date, "mall_event");
      var rosterRows = rosterRowsFor(state.scenario);
      var busy = busiest(rows);
      var showRoster = state.date === rDate;
      var html = "";

      html += '<div class="pl-head"><h2>The day ahead, hour by hour</h2>' + tagFor(forecast.source);
      html += '<div class="pl-switch">';
      SCENARIOS.forEach(function (sc) {
        html += '<button type="button" class="btn' + (state.scenario === sc.id ? " active" : "") + '" data-scenario="' + sc.id + '">' + sc.label + "</button>";
      });
      html += "</div></div>";

      html += '<div class="pl-days" role="group" aria-label="Day">';
      days.forEach(function (d) {
        var l = dayLabel(d);
        html += '<button type="button" class="btn pl-day' + (state.date === d ? " active" : "") + '" data-date="' + d + '">' +
                "<b>" + l.wd + "</b><span>" + l.day + "</span></button>";
      });
      html += "</div>";

      html += chartSVG(rows);

      html += '<p class="pl-say">';
      if (busy) {
        html += rushText(rows);
      } else {
        html += "No forecast for this day.";
      }
      html += "</p>";
      var note = state.scenario === "mall_event" ? forecast.note_mall_event : forecast.note;
      if (note) html += '<p class="note">' + esc(note) + (forecast.trained_on ? " Trained on " + esc(forecast.trained_on) + "." : "") + "</p>";

      // roster
      var rl = dayLabel(rDate);
      html += '<h3 class="pl-sub">Roster for ' + (rl.wd ? rl.wd + " " + rl.day : rDate) + "</h3>";
      if (!showRoster) {
        html += '<p class="note">Roster is planned one day ahead.</p>';
      } else if (!rosterRows.length) {
        html += '<p class="note">No roster rows for this scenario.</p>';
      } else {
        html += '<table class="pl-roster"><thead><tr><th>Hour</th><th>Orders expected</th><th>Crew needed</th><th>Crew planned</th><th>Change</th></tr></thead><tbody>';
        var byHourRows = {};
        rows.forEach(function (r) { byHourRows[r.hour] = r; });
        rosterRows.forEach(function (r) {
          var ch = changeFor(r);
          var f = byHourRows[r.hour];
          html += "<tr><td>" + hh(r.hour) + "</td><td>" + (f ? f.orders : "\u2014") + "</td><td>" + r.crew_needed + "</td><td>" + r.crew_planned +
                  '</td><td class="pl-chg pl-chg-' + ch.kind + '">' + esc(ch.text) + "</td></tr>";
        });
        html += "</tbody></table>";
      }

      // summary
      var baseRoster = rosterRowsFor("base");
      var part = rosterSummary(rosterRows), basePart = rosterSummary(baseRoster);
      var sum = [];
      if (showRoster) {
        sum.push(plural(part.part_timer_hours, "part-timer hour") + " to add, " + plural(part.over_rostered_hours, "crew hour") + " more than needed. The guided run plays its morning on the planned crew, before anyone approves the part-timer.");
        if (state.scenario === "mall_event") {
          var d = diff(baseRows, eventRows);
          if (d.from === null) {
            sum.push("No change against the normal day.");
          } else {
            var more = part.part_timer_hours - basePart.part_timer_hours;
            sum.push("Against the normal day: " + (d.extra_orders >= 0 ? "+" : "") + d.extra_orders + " orders between " + hh(d.from) + " and " + hh(d.to) +
              ", " + (more === 0 ? "no more part-timer hours" : (more > 0 ? "+" + plural(more, "more part-timer hour") : plural(-more, "fewer part-timer hour"))) + ".");
          }
        }
      }
      if (sum.length) html += '<p class="pl-say">' + esc(sum.join(" ")) + "</p>";

      var q = qualityLine(report);
      if (q) html += '<p class="note">' + esc(q) + "</p>";

      if (state.approved && state.approved.scenario === state.scenario) {
        html += '<p class="pl-approved">Approved by the manager.</p>';
      } else {
        html += '<button type="button" class="btn pl-approve">Approve roster</button>';
      }
      host.innerHTML = html;
    }

    function onClick(ev) {
      var t = ev.target;
      while (t && t !== host && !(t.dataset && (t.dataset.scenario || t.dataset.date || t.className.indexOf("pl-approve") >= 0))) t = t.parentNode;
      if (!t || t === host) return;
      if (t.dataset.scenario) {
        if (t.dataset.scenario !== state.scenario) {
          state.scenario = t.dataset.scenario;
          state.approved = null;
          render();
        }
      } else if (t.dataset.date) {
        state.date = t.dataset.date;
        state.approved = null;
        render();
      } else if (t.className.indexOf("pl-approve") >= 0) {
        var d = new Date();
        state.approved = { scenario: state.scenario, time: pad(d.getHours()) + ":" + pad(d.getMinutes()) };
        if (onApprove) onApprove({ scenario: state.scenario, rows: rosterRowsFor(state.scenario) });
        render();
      }
    }
    host.addEventListener("click", onClick);
    render();

    return { destroy: function () { host.removeEventListener("click", onClick); root.innerHTML = ""; } };
  }

  g.LancarPlan = {
    RUSH: RUSH,
    rowsFor: rowsFor,
    dates: dates,
    rosterDate: rosterDate,
    busiest: busiest,
    rosterSummary: rosterSummary,
    diff: diff,
    changeFor: changeFor,
    qualityLine: qualityLine,
    chartSVG: chartSVG,
    load: load,
    mount: mount
  };
})(typeof window !== "undefined" ? window : globalThis);
