/* The four short pages behind "More": Results, Forecast, Why 5G, How it works.
   Every number here is read from the files the engine and the first page use (results/*.json,
   web/data/*.json) or from data/forecast-why.js, which is computed from the same model.
   Nothing is typed in by hand except the words. */
(function () {
  "use strict";

  var RUSH = (window.LancarPlan && window.LancarPlan.RUSH) || 35;
  var DEMO_DATE = "2026-12-09";

  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function hh(h) { return (h < 10 ? "0" : "") + h + ":00"; }
  function num(v, d) { return (+v).toFixed(d == null ? (Math.abs(v - Math.round(v)) < 0.001 ? 0 : 1) : d); }
  function pct(v) { return Math.round(v * 100) + "%"; }

  // ---------- Results ----------
  // Three shops on the same customers: the same crew with no Lancar, a stricter crew with no Lancar, and Lancar.
  var SAME = "bar_first", STRICT = "rounds", LANCAR = "lancar";
  function results(data) {
    var study = data.beforeAfterApp, h = study && study.holdout_seeds_91_120;
    if (!h) return "<p>The results file did not load.</p>";
    var a = h.runs[SAME], b = h.runs[LANCAR], sum = h.summary, vs = h.lancar_lost_against;
    var pairs = a.map(function (r, i) { return { without: r.lost, with_: b[i].lost }; }).sort(function (p, q) { return q.without - p.without || q.with_ - p.with_; });
    var top = 0;
    pairs.forEach(function (p) { top = Math.max(top, p.without, p.with_); });
    var W = 664, H = 200, L = 30, B = 22, T = 8, step = (W - L - 6) / pairs.length, sy = (H - T - B) / top;
    var y = function (v) { return H - B - v * sy; };
    var svg = '<svg class="sh-chart" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Customers lost on each of the 30 mornings, with Lancar and without">';
    [0, 10, 20, 30].forEach(function (t) {
      if (t > top) return;
      svg += '<line x1="' + L + '" x2="' + W + '" y1="' + y(t) + '" y2="' + y(t) + '" class="sh-grid"/><text x="' + (L - 7) + '" y="' + (y(t) + 4) + '" text-anchor="end" class="sh-axis">' + t + "</text>";
    });
    pairs.forEach(function (p, i) {
      var x = L + step * (i + 0.5), cls = p.with_ < p.without ? "sh-down" : p.with_ > p.without ? "sh-up" : "sh-same";
      svg += '<line x1="' + x + '" x2="' + x + '" y1="' + y(p.without) + '" y2="' + y(p.with_) + '" class="' + cls + '"/>' +
        '<circle cx="' + x + '" cy="' + y(p.without) + '" r="4.2" class="sh-dot-without"/><circle cx="' + x + '" cy="' + y(p.with_) + '" r="4.2" class="sh-dot-with"/>';
    });
    svg += '<text x="' + L + '" y="' + (H - 4) + '" class="sh-axis">each line is one morning</text></svg>';
    svg = '<div class="sh-scroll">' + svg + "</div>";

    // label, metric, decimals, +1 when a higher number is better, the words for better and worse
    var rows = [
      ["Customers lost", "lost", null, -1, "fewer", "more"], ["Minutes standing with a drink and no seat", "standing_min", 0, -1, "fewer", "more"],
      ["Table-minutes left dirty", "dirty_table_min", 0, -1, "fewer", "more"], ["Wait to order, minutes", "wait_min_avg", 1, -1, "shorter", "longer"],
      ["Order to drink, minutes", "drink_min_avg", 1, -1, "shorter", "longer"], ["App customer's wait, minutes", "app_wait_min_avg", 1, -1, "shorter", "longer"],
      ["Drinks served", "served", null, 1, "more", "fewer"]
    ];
    var table = '<table class="sh-table"><thead><tr><th>Median of the 30 mornings</th><th>Same crew, no Lancar</th><th>Stricter crew, no Lancar</th><th>With Lancar</th></tr></thead><tbody>';
    rows.forEach(function (r) {
      // morning by morning, Lancar against the same crew
      var better = 0, worse = 0, same = 0;
      b.forEach(function (m, i) { var d = (m[r[1]] - a[i][r[1]]) * r[3]; if (d > 0) better++; else if (d < 0) worse++; else same++; });
      var parts = [];
      if (better) parts.push(r[4] + " on " + better);
      if (worse) parts.push(r[5] + " on " + worse);
      if (same >= 10) parts.push("the same on " + same);
      var tone = !worse ? "good" : !better ? "bad" : "mixed";
      table += "<tr><th>" + r[0] + '<span class="sh-count" data-tone="' + tone + '">' + parts.join(", ") + "</span></th><td>" + num(sum[SAME][r[1]].median, r[2]) + "</td><td>" + num(sum[STRICT][r[1]].median, r[2]) + "</td><td>" + num(sum[LANCAR][r[1]].median, r[2]) + "</td></tr>";
    });
    table += "</tbody></table>";

    return "<h2>Thirty rush mornings kept back from tuning</h2>" +
      '<p class="sh-lead">The median morning lost <b>' + num(sum[SAME].lost.median) + "</b> customers with the same crew and no Lancar, <b>" + num(sum[STRICT].lost.median) + "</b> with a stricter crew, and <b>" + num(sum[LANCAR].lost.median) + "</b> with Lancar.</p>" +
      svg +
      '<p class="sh-key"><span class="k-without">same crew, no Lancar</span><span class="k-with">with Lancar</span> Fewer lost on ' + vs[SAME].lower + " mornings, more on " + vs[SAME].higher + ", the same on " + vs[SAME].same + ".</p>" +
      table +
      '<p class="sh-note">The stricter crew walks the tables every 10 minutes whatever the bar is doing. Against it Lancar lost fewer customers on ' + vs[STRICT].lower +
      " mornings, more on " + vs[STRICT].higher + ", the same on " + vs[STRICT].same + ". Under each row: on how many of the 30 mornings Lancar did better or worse than the same crew. The price is at the counter: ordering takes about a minute longer on every morning, because the counter pauses while the till person clears tables.</p>" +
      '<p class="sh-note">All of this is simulated. One order in three comes in on the app, the share Starbucks reports for its US company-operated stores. The table rule\u2019s one setting was chosen on mornings 2001 to 2300; mornings 91 to 120, shown here, had been used for the earlier rule.</p>';
  }

  // ---------- Forecast ----------
  var pickedHour = null;
  function forecast(data) {
    var why = window.LancarWhy, rep = data.report, f = data.forecast;
    if (!f || !rep) return "<p>The forecast file did not load.</p>";
    var rows = f.rows.filter(function (r) { return r.date === DEMO_DATE && r.scenario === "base"; });
    var top = 0; rows.forEach(function (r) { top = Math.max(top, r.high); });
    if (pickedHour == null) pickedHour = rows.slice().sort(function (p, q) { return q.orders - p.orders; })[0].hour;
    var W = 664, H = 190, L = 30, B = 24, T = 14, step = (W - L) / rows.length, sy = (H - T - B) / top;
    var y = function (v) { return H - B - v * sy; };
    var svg = '<svg class="sh-chart sh-bars" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Orders forecast for each hour of the day">';
    svg += '<line x1="' + L + '" x2="' + W + '" y1="' + y(RUSH) + '" y2="' + y(RUSH) + '" class="sh-rush"/><text x="' + (W - 2) + '" y="' + (y(RUSH) - 5) + '" text-anchor="end" class="sh-axis sh-rush-t">a rush: ' + RUSH + " orders an hour</text>";
    rows.forEach(function (r, i) {
      var x = L + step * i + 5, w = step - 10, cx = x + w / 2, rush = r.orders >= RUSH;
      svg += '<g class="sh-bar' + (rush ? " is-rush" : "") + (r.hour === pickedHour ? " is-picked" : "") + '" data-hour="' + r.hour + '" tabindex="0" role="button" aria-label="' + hh(r.hour) + ", " + r.orders + ' orders">' +
        '<rect x="' + (x - 5) + '" y="0" width="' + step + '" height="' + H + '" class="sh-hit"/>' +
        '<rect x="' + x + '" y="' + y(r.orders) + '" width="' + w + '" height="' + (r.orders * sy) + '"/>' +
        '<line x1="' + (x + w - 5) + '" x2="' + (x + w - 5) + '" y1="' + y(r.high) + '" y2="' + y(r.low) + '" class="sh-band"/>' +
        '<text x="' + (cx - 5) + '" y="' + (y(r.orders) - 5) + '" text-anchor="middle" class="sh-val">' + r.orders + "</text>" +
        '<text x="' + cx + '" y="' + (H - 7) + '" text-anchor="middle" class="sh-axis">' + (r.hour < 10 ? "0" : "") + r.hour + "</text></g>";
    });
    svg = '<div class="sh-scroll">' + svg + "</svg></div>";

    var chain = "";
    var w = why && why.hours.filter(function (x) { return x.hour === pickedHour; })[0];
    if (w) {
      var steps = [
        ["An average hour", null, why.average_hour],
        ["Time of day, " + hh(w.hour), w.time_of_day], ["Day of week, " + why.weekday, w.weekday],
        ["Same hour in recent weeks", w.recent], ["Sales grew across the six months", w.trend]
      ];
      var run = why.average_hour, max = 0, vals = [];
      steps.forEach(function (s, i) { if (i) run *= s[1]; vals.push(run); max = Math.max(max, run); });
      chain = '<h3>Why ' + w.orders + " orders at " + hh(w.hour) + '</h3><ol class="sh-why">';
      steps.forEach(function (s, i) {
        chain += "<li><span>" + esc(s[0]) + "</span><b>" + (i ? "× " + s[1].toFixed(2) : "") + '</b><i><u style="width:' + (100 * vals[i] / max).toFixed(1) + '%"></u></i><em>' + vals[i].toFixed(1) + "</em></li>";
      });
      chain += '</ol><p class="sh-note">The model\'s own terms, multiplied. Press any hour.</p>';
    }

    var d = rep.decision;
    return "<h2>A forecast trained on six months of real café sales</h2>" +
      '<p class="sh-lead">On ' + rep.test_days + " days it had never seen, it caught <b>" + d.model.rush_hours_flagged + " of " + d.model.rush_hours + "</b> rush hours. Copying last week caught <b>" + d.baseline_last_week.rush_hours_flagged + "</b>.</p>" +
      svg + chain +
      '<p class="sh-note">False alarms: ' + d.model.rush_false_alarms + " against " + d.baseline_last_week.rush_false_alarms + ". Error: " + pct(rep.model.wape) + " against " + pct(rep.baseline_last_week.wape) +
      ". Data: " + esc(f.trained_on.replace(" (public CC0 data)", "")) + ", public. The thin line beside each bar is where 8 in 10 test days fell. A delayed train is in no forecast, which is what the live counts are for.</p>";
  }

  // ---------- The day ----------
  function day(data) {
    var g = window.LancarDayGrid, names = { queue: "Queue", pickup: "Pick-up", seat_a: "Seating A", seat_b: "Seating B" };
    if (!g) return "<p>The day file did not load.</p>";
    var peak = 0; g.zones.forEach(function (z) { z.people.forEach(function (v) { peak = Math.max(peak, v); }); });
    var grid = '<div class="sh-scroll"><table class="sh-grid-t"><thead><tr><th></th>';
    g.hours.forEach(function (h) { grid += "<th>" + (h < 10 ? "0" : "") + h + "</th>"; });
    grid += "</tr></thead><tbody>";
    g.zones.forEach(function (z) {
      grid += "<tr><th>" + names[z.id] + "</th>";
      z.people.forEach(function (v) { var a = v / peak; grid += '<td style="background:rgba(196,62,16,' + (0.06 + 0.84 * a).toFixed(2) + ");color:" + (a > 0.6 ? "#fff" : "inherit") + '">' + num(v, 1) + "</td>"; });
      grid += "</tr>";
    });
    grid += "</tbody></table></div>";
    var e = data.energyDay && data.energyDay.summary, air = "";
    // The closing study below comes from the stand-in rules; it is left out while the energy owner's engine runs the AC.
    var engineMode = typeof window !== "undefined" && window.LancarEnergy && window.LancarEnergy.ENGINE_MODE;
    if (e && e.all_units_on && e.lancar && !engineMode) air = '<p class="sh-lead">Lancar kept Seating B closed for <b>' + num(e.lancar.seating_b_closed_hours.median, 1) + "</b> of the 15 hours. Air-conditioning: " +
      num(e.all_units_on.kwh.median, 1) + " kWh with every unit on, <b>" + num(e.lancar.kwh.median, 1) + "</b> with Lancar. Its unit is never switched off: the set temperature goes from 24 °C to 26 °C, and the lights dim.</p>";
    return "<h2>Where the people are, hour by hour</h2>" +
      '<p class="sh-lead">The rush is three hours of fifteen. Outside it, Seating B is close to empty.</p>' + grid + air +
      '<p class="sh-note">Simulated: mean people in each zone over ' + g.days + " full days run from the forecast, every zone open." + (engineMode ? "" : " Closed hours and kWh are medians of the same " + g.days + " days. The energy rules here are a stand-in.") + "</p>";
  }

  // ---------- Why 5G ----------
  function fiveG() {
    var nodes = [
      ["Camera with a SIM", "no server beside it"], ["5G", "video, upstream, all day"], ["AI at the network edge", "frames analysed, then dropped"],
      ["Lancar", "four counts every 2 seconds"], ["Door sign, watch, phone", "one instruction, with the reason"]
    ];
    var flow = '<ol class="sh-flow">';
    nodes.forEach(function (n) { flow += "<li><b>" + n[0] + "</b><span>" + n[1] + "</span></li>"; });
    flow += "</ol>";
    return "<h2>A camera with a SIM. No server, no cabling in the shop.</h2>" + flow +
      '<dl class="sh-points">' +
      "<div><dt>Video needs the uplink</dt><dd>Mall Wi-Fi is shared with every shopper. A fixed camera sending 2 to 4 Mbps upstream is a use 5G RedCap was specified for. " +
      '<a href="https://arxiv.org/abs/2203.05634" target="_blank" rel="noopener">Source: Ericsson on 3GPP Release 17, Table I</a></dd></div>' +
      "<div><dt>No server, no cabling</dt><dd>The AI runs at the operator's edge, so a rented unit needs no server and no cable run.</dd></div>" +
      "<div><dt>No picture is kept</dt><dd>Frames are analysed and dropped. Only counts are stored.</dd></div>" +
      "</dl>" +
      '<p class="sh-note">Simulated here: the cameras, the 5G link and the edge. Press <b>Cut the feed</b> under the shop to see Lancar hold its alerts.</p>';
  }

  // ---------- How it works ----------
  function how() {
    var steps = [
      ["Sense", "Cameras send video over 5G. AI at the edge turns it into four counts. A fifth camera outside counts who walks on."],
      ["Forecast", "Orders for each hour, from a model trained on real café sales."],
      ["Compare", "Live arrivals against the forecast. Each zone against its limit."],
      ["Decide", "One job for one person, with the reason. No job when the bar is at its limit or the counts are old."],
      ["Act", "The watch buzzes. The result is read from the same counts."]
    ];
    var list = '<ol class="sh-loop">';
    steps.forEach(function (s) { list += "<li><b>" + s[0] + "</b><span>" + s[1] + "</span></li>"; });
    list += "</ol>";
    return "<h2>One loop, every 2 seconds</h2>" + list +
      '<div class="sh-real"><div><h3>Real</h3><ul><li>The forecast: public café sales, tested on unseen days</li><li>The decision rules: the same code runs the 30 mornings</li><li>The alert to a real phone</li></ul></div>' +
      "<div><h3>Simulated</h3><ul><li>The shop and its customers</li><li>The cameras, the 5G link and the edge AI</li><li>The air-conditioning and the lights</li></ul></div></div>";
  }

  var PAGES = { results: ["Results", results], forecast: ["Forecast", forecast], day: ["The day", day], g5: ["Why 5G", fiveG], how: ["How it works", how] };

  function start(app) {
    var sheet = document.getElementById("nx-sheet"), body = document.getElementById("nx-sheet-body"), tabs = document.getElementById("nx-sheet-tabs");
    if (!sheet) return;
    var current = null;
    Object.keys(PAGES).forEach(function (k) {
      var b = document.createElement("button");
      b.type = "button"; b.className = "sh-tab"; b.textContent = PAGES[k][0]; b.setAttribute("data-sheet", k);
      tabs.appendChild(b);
    });
    function show(k) {
      if (!PAGES[k]) return;
      current = k;
      body.innerHTML = PAGES[k][1](app.data || {});
      body.scrollTop = 0;
      tabs.querySelectorAll("[data-sheet]").forEach(function (b) { b.classList.toggle("active", b.getAttribute("data-sheet") === k); });
      if (sheet.hidden) { sheet.hidden = false; void sheet.offsetWidth; }
      if (!sheet.classList.contains("open") && window.LancarCamView) window.LancarCamView.close(); // a large camera picture would show half-covered beside the sheet
      sheet.classList.add("open");
      document.body.classList.add("sheet-open");
    }
    function close() { sheet.classList.remove("open"); document.body.classList.remove("sheet-open"); sheet.hidden = true; current = null; }
    function pick(target) {
      var g = target.closest && target.closest("[data-hour]");
      if (!g) return false;
      pickedHour = parseInt(g.getAttribute("data-hour"), 10);
      body.innerHTML = forecast(app.data || {});
      return true;
    }
    tabs.addEventListener("click", function (e) { var k = e.target.getAttribute("data-sheet"); if (k) show(k); });
    body.addEventListener("click", function (e) { pick(e.target); });
    body.addEventListener("keydown", function (e) { if ((e.key === "Enter" || e.key === " ") && pick(e.target)) { e.preventDefault(); var again = body.querySelector('[data-hour="' + pickedHour + '"]'); if (again) again.focus(); } });
    document.getElementById("nx-sheet-close").addEventListener("click", close);
    var play = document.getElementById("play");
    if (play) play.addEventListener("click", function () { if (current) close(); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && current) close(); });
    sheet.addEventListener("click", function (e) { e.stopPropagation(); });
    document.querySelectorAll("[data-open]").forEach(function (b) {
      b.addEventListener("click", function () { show(b.getAttribute("data-open")); });
    });
    window.LancarSheets = { show: show, close: close, current: function () { return current; } };
  }

  (function wait() { if (window.LancarApp) start(window.LancarApp); else window.requestAnimationFrame(wait); })();
})();
