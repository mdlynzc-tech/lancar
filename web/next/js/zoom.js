/* Zoom out: the live floor shrinks into the foot of a rail (shop, 5G cell, edge cloud) and the
   forecast board opens beside it. Every figure on the board is read from the files the page
   already loads (window.LancarData, window.LancarWhy) or counted from the running shop's own
   messages. The figure logic is pure (board, live) so web/tests/check-zoom.js can test it. */
(function (g) {
  "use strict";

  var DEMO_DATE = "2026-12-09";   // the forecast day the page plays, the same constant as sheets.js
  var STEP_S = 2;                 // simulated seconds between two zone-state messages
  var ZOOM_MS = 700;
  var MIN_WIDTH = 1100;           // the button is offered from this viewport width up
  var DOT_GAP_MS = 900;           // at most one blue dot this often, so 1x and 4x look the same
  var RENDER_MS = 500;
  var ARRIVALS_MIN_GAP = 4;       // the page's own chance rule (ARRIVALS_MIN_GAP in web/js/dashboard.js; check-zoom.js keeps the two equal)
  var MIN_FORECAST_FOR_PCT = 20; // below this many forecast arrivals the percentage is mostly chance
  var ALPHA_MIN = 40;             // canvas pixels fainter than this (the soft shadow) are not part of the floor model
  var NAMES = { base: "Normal day", mall_event: "Mall event forecast" };
  var ZONE_TITLE = { queue: "Queue", pickup: "Pick-up", seat_a: "Seating A", seat_b: "Seating B" };

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function hh(h) { return pad(h) + ":00"; }
  function hhmm(s) { return pad(Math.floor(s / 3600) % 24) + ":" + pad(Math.floor(s % 3600 / 60)); }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function rushLevel() { return (g.LancarPlan && g.LancarPlan.RUSH) || (g.LancarData && g.LancarData.report && g.LancarData.report.decision.rush_level); }

  // ---------- pure: the board from the files ----------
  function rowsFor(forecast, scenario) {
    return ((forecast && forecast.rows) || []).filter(function (r) { return r.date === DEMO_DATE && r.scenario === scenario; })
      .slice().sort(function (a, b) { return a.hour - b.hour; });
  }
  function scenarios(forecast) {
    var seen = {}, out = [];
    ((forecast && forecast.rows) || []).forEach(function (r) { if (r.date === DEMO_DATE && !seen[r.scenario]) { seen[r.scenario] = true; out.push(r.scenario); } });
    out.sort(function (a, b) { return (a === "base" ? 0 : 1) - (b === "base" ? 0 : 1); });
    return out;
  }
  function sum(rows) { var t = 0; rows.forEach(function (r) { t += r.orders; }); return t; }

  function board(data, why, scenario) {
    data = data || {};
    scenario = scenario || "base";
    var f = data.forecast, rep = data.report, rush = rushLevel();
    var rows = rowsFor(f, scenario);
    if (!rows.length) return null;
    // the Forecast sheet's rule: the first hour after a sort by orders
    var peak = rows.slice().sort(function (p, q) { return q.orders - p.orders; })[0];
    var total = sum(rows), baseTotal = sum(rowsFor(f, "base"));
    var crew = (((data.roster && data.roster.rows) || []).filter(function (r) { return r.scenario === scenario && r.hour === peak.hour; }))[0] || null;
    var d = rep && rep.decision;
    return {
      date: DEMO_DATE, scenario: scenario, scenarios: scenarios(f), rush: rush,
      rows: rows, first: rows[0].hour, last: rows[rows.length - 1].hour,
      peak: { hour: peak.hour, orders: peak.orders, low: peak.low, high: peak.high },
      total: total, vsBase: total - baseTotal,
      crew: crew ? { needed: crew.crew_needed, planned: crew.crew_planned, part_timers: crew.part_timers } : null,
      test: d ? {
        days: rep.test_days, flagged: d.model.rush_hours_flagged, rush_hours: d.model.rush_hours,
        baseline_flagged: d.baseline_last_week.rush_hours_flagged,
        false_alarms: d.model.rush_false_alarms, baseline_false_alarms: d.baseline_last_week.rush_false_alarms
      } : null,
      band_in_10: rep && typeof rep.band_coverage === "number" ? Math.round(rep.band_coverage * 10) : null,
      shares: rows.map(function (r) { return { hour: r.hour, share: total ? r.orders / total : 0, rush: r.orders >= rush }; }),
      rushHours: rows.filter(function (r) { return r.orders >= rush; }).map(function (r) { return r.hour; }),
      note: scenario === "mall_event" && f ? f.note_mall_event : null,
      change: scenario !== "base" && g.LancarPlan ? g.LancarPlan.diff(rowsFor(f, "base"), rows) : null,
      why: why && why.date === DEMO_DATE ? why : null
    };
  }

  // The model's own terms for one hour, as the Forecast sheet lists them.
  function whyRows(why, hour) {
    if (!why || !why.hours || !why.hours.length) return null;
    var w = why.hours.filter(function (x) { return x.hour === hour; })[0];
    if (!w) return null;
    return {
      hour: w.hour, orders: w.orders, average: why.average_hour,
      terms: [
        ["Time of day", w.time_of_day], [why.weekday, w.weekday],
        ["Recent weeks", w.recent], ["Six-month growth", w.trend]
      ]
    };
  }

  // Forecast orders between two simulated times, each hour's orders spread evenly over the hour.
  function forecastBetween(rows, from, to) {
    var t = 0;
    rows.forEach(function (r) {
      var a = Math.max(r.hour * 3600, from), b = Math.min((r.hour + 1) * 3600, to);
      if (b > a) t += r.orders * (b - a) / 3600;
    });
    return t;
  }

  // ---------- pure: the live figures from the counts ----------
  // state: { rows, openS (when the shop opened), nowS (the time of the latest counts),
  //          samples: [{ s, n }] the running count of orders since opening, oldest first }
  // Everyone who has walked in since opening, from counters the shop already reports: people who
  // reached pick-up (counter customers after ordering, app customers on arrival), plus those still
  // in the queue or at a till, plus walk-ins who saw the queue and walked on. The simulator draws one
  // arrival for each forecast order, spread evenly over its hour, so this is the forecast's own unit.
  // (App orders are placed 3 to 8 minutes before their owner walks in, so counting them would run ahead.)
  function arrivals(zones, st, m) {
    var z = {};
    (zones || []).forEach(function (x) { z[x.id] = x; });
    if (!z.queue || !z.pickup) return null;
    return z.pickup.in_total + z.queue.people + (st && st.atTill ? 1 : 0) + (st && st.order2 ? 1 : 0) + ((m && m.turned_away) || 0);
  }

  function live(state) {
    var rows = state.rows || [], openS = state.openS, nowS = state.nowS, smp = state.samples || [];
    if (!smp.length || nowS == null || openS == null) return null;
    var s0 = smp[0].s;
    function countAt(T) {
      if (T <= openS) return 0;
      if (T < s0) return null; // the page was not listening yet
      var n = null;
      for (var i = 0; i < smp.length && smp[i].s <= T; i++) n = smp[i].n;
      return n;
    }
    var soFar = smp[smp.length - 1].n, expected = forecastBetween(rows, openS, nowS);
    var hours = [];
    rows.forEach(function (r) {
      var a = Math.max(r.hour * 3600, openS), b = Math.min((r.hour + 1) * 3600, nowS);
      if (b <= a) return;
      var ca = countAt(a), cb = countAt(b);
      if (ca === null || cb === null) return;
      hours.push({ hour: r.hour, n: cb - ca, forecast: forecastBetween(rows, a, b), partial: a > r.hour * 3600 || b < (r.hour + 1) * 3600 });
    });
    var nowHour = Math.floor(nowS / 3600), thisHour = hours.filter(function (x) { return x.hour === nowHour; })[0];
    return {
      openS: openS, nowS: nowS, soFar: soFar, expected: expected,
      pct: expected >= MIN_FORECAST_FOR_PCT ? (soFar - expected) / expected * 100 : null,
      hours: hours, thisHour: thisHour ? thisHour.n : 0,
      hour: function (h) { return hours.filter(function (x) { return x.hour === h; })[0] || null; }
    };
  }

  function liveFor(forecast, openS, nowS, samples) { return live({ rows: rowsFor(forecast, "base"), openS: openS, nowS: nowS, samples: samples }); }

  function signedPct(p) { var r = Math.round(p); return (r > 0 ? "+" : r < 0 ? "−" : "") + Math.abs(r) + "%"; }

  // Every piece of board text, from the board, the live counts (always against the normal-day rows,
  // which is what the simulator runs) and the clock. No DOM: check-zoom.js tests these strings.
  function text(B, L, nowS) {
    var t = {}, base = B.scenario === "base";
    t.peak = String(B.peak.orders);
    t.peakD = hh(B.peak.hour) + " · band " + B.peak.low + " to " + B.peak.high;
    t.total = String(B.total);
    t.totalD = B.vsBase ? (B.vsBase > 0 ? "+" : "") + B.vsBase + " vs normal day" : "";
    if (B.crew) { t.crew = String(B.crew.needed); t.crewD = B.crew.planned + " planned" + (B.crew.part_timers ? " + " + B.crew.part_timers + " part-timer" + (B.crew.part_timers === 1 ? "" : "s") : ", no part-timer"); }
    if (B.test) {
      t.test = String(B.test.flagged); t.testU = "of " + B.test.rush_hours;
      t.testD = B.test.days + " test days · last week's copy " + B.test.baseline_flagged + " · false alarms " + B.test.false_alarms + " vs " + B.test.baseline_false_alarms;
    }
    t.chartHint = B.band_in_10 != null ? B.band_in_10 + " in 10 band" : "";
    var hr = Math.floor((nowS || 0) / 3600), row = B.rows.filter(function (r) { return r.hour === hr; })[0];
    t.badgeNow = row ? "now " + hhmm(nowS) + " · forecast " + row.orders + " this hour" : null;
    // the live figures stand beside the normal-day forecast only
    var shown = !!L && base;
    t.peakNow = t.totalNow = t.liveVal = t.stripHour = t.stripFc = null;
    if (shown) {
      var by = hhmm(L.nowS), ph = L.hour(B.peak.hour);
      var peakEnd = (B.peak.hour + 1) * 3600;
      t.peakNow = ph ? ph.n + " arrived · forecast " + Math.round(ph.forecast) + " by " + (L.nowS < peakEnd ? by : hh(B.peak.hour + 1))
        : L.openS >= peakEnd ? "peak before opening" : L.nowS >= peakEnd ? null : "peak hour ahead";
      t.totalNow = L.soFar + " arrived · forecast " + Math.round(L.expected) + " by " + by;
      t.liveLbl = "Today so far";
      t.liveVal = L.pct === null ? L.soFar + " against " + Math.round(L.expected)
        : Math.abs(L.soFar - L.expected) < ARRIVALS_MIN_GAP ? "in line" : signedPct(L.pct);
      var th = L.hour(Math.floor(L.nowS / 3600));
      t.stripHour = String(th ? th.n : 0);
      t.stripFc = th ? "forecast " + Math.round(th.forecast) + " so far" : "";
    }
    var w = base ? whyRows(B.why, hr) : null;
    if (w) {
      t.whyHead = "Why " + w.orders + " orders at " + hh(w.hour);
      t.whyRows = [["Average hour", w.average.toFixed(2)]].concat(w.terms.map(function (x) { return [x[0], "× " + x[1].toFixed(2)]; }));
      t.whyNote = null;
    } else {
      // the long note stays on the chip's title; here the change itself, from the two forecasts
      var c = B.change;
      t.whyHead = "Why this forecast";
      t.whyRows = c && c.from !== null ? [["Normal day", String(B.total - B.vsBase)], ["Mall event, " + hh(c.from) + " to " + hh(c.to), (c.extra_orders > 0 ? "+" : "") + c.extra_orders]] : [];
      t.whyNote = c && c.from !== null ? "Chosen for the demo, not learned" : null;
    }
    return t;
  }

  function spans(hours) {
    var out = [];
    hours.slice().sort(function (a, b) { return a - b; }).forEach(function (h) {
      var last = out[out.length - 1];
      if (last && last.to === h) last.to = h + 1; else out.push({ from: h, to: h + 1 });
    });
    return out;
  }
  function med(x) { return x && typeof x.median === "number" ? x.median : null; }

  // grid: LancarDayGrid. seats: { seat_a, seat_b } capacities as the shop reports them.
  function more(data, grid, scenario, seats) {
    data = data || {};
    var P = g.LancarPlan, out = {};
    var rows = rowsFor(data.forecast, scenario), byHour = {};
    rows.forEach(function (r) { byHour[r.hour] = r; });
    if (grid && grid.zones) {
      var peak = 0, z = {};
      grid.zones.forEach(function (x) { z[x.id] = x; x.people.forEach(function (v) { peak = Math.max(peak, v); }); });
      out.grid = { hours: grid.hours, days: grid.days, peak: peak,
        zones: grid.zones.map(function (x) { return { id: x.id, name: ZONE_TITLE[x.id] || x.id, cells: x.people.map(function (v) { return { v: v, a: peak ? v / peak : 0 }; }) }; }) };
      if (z.seat_a && z.seat_b && seats) {
        out.seats = { hours: grid.hours, a: z.seat_a.people, b: z.seat_b.people, capA: seats.seat_a, capB: seats.seat_b, cap: seats.seat_a + seats.seat_b, days: grid.days,
          ab: z.seat_a.people.map(function (v, i) { return v + z.seat_b.people[i]; }),
          peak: Math.max.apply(null, z.seat_a.people.map(function (v, i) { return v + z.seat_b.people[i]; })) };
      }
    }
    var ro = ((data.roster && data.roster.rows) || []).filter(function (r) { return r.scenario === scenario; }).sort(function (a, b) { return a.hour - b.hour; });
    out.roster = ro.map(function (r) {
      var o = { hour: r.hour, orders: byHour[r.hour] ? byHour[r.hour].orders : null, needed: r.crew_needed, planned: r.crew_planned, part: r.part_timers, change: P ? P.changeFor(r).text : "" };
      o.cells = [hh(o.hour), o.orders == null ? "" : String(o.orders), String(o.needed), o.change];
      return o;
    });
    var e = data.energyDay && data.energyDay.summary;
    if (e && e.lancar && e.all_units_on && !(typeof window !== "undefined" && window.LancarEnergy && window.LancarEnergy.ENGINE_MODE)) { // stand-in closing study: not shown while the energy owner's engine runs the AC
      out.energy = { closedH: med(e.lancar.seating_b_closed_hours), hours: grid ? grid.hours.length : null,
        kwhOn: med(e.all_units_on.kwh), kwhLancar: med(e.lancar.kwh), walkOn: med(e.all_units_on.walkouts), walkLancar: med(e.lancar.walkouts),
        runs: data.energyDay.runs && data.energyDay.runs.length ? data.energyDay.runs.length : null };
      var E = out.energy;
      E.rows = [["Seating B closed", E.closedH.toFixed(1) + " h" + (E.hours ? " of " + E.hours : "")], ["Air-con, all units on", E.kwhOn.toFixed(1) + " kWh"], ["Air-con, with Lancar", E.kwhLancar.toFixed(1) + " kWh"]];
      if (E.walkOn != null && E.walkLancar != null) E.rows.push(["Walk-outs, all units on", String(E.walkOn)], ["Walk-outs, with Lancar", String(E.walkLancar)]);
    }
    var rp = data.report, d = rp && rp.decision;
    if (d && rp.model && rp.baseline_last_week) {
      out.model = { days: rp.test_days, coverage: rp.band_coverage, rush_hours: d.model.rush_hours, measures: [
        { label: "Error", model: rp.model.wape, base: rp.baseline_last_week.wape, pct: true, lower: true },
        { label: "Rush hours caught", model: d.model.rush_hours_flagged, base: d.baseline_last_week.rush_hours_flagged, of: d.model.rush_hours },
        { label: "False alarms", model: d.model.rush_false_alarms, base: d.baseline_last_week.rush_false_alarms, lower: true },
        { label: "Crew right", model: d.model.crew_exact_share, base: d.baseline_last_week.crew_exact_share, pct: true },
        { label: "Crew within one", model: d.model.crew_within_one_share, base: d.baseline_last_week.crew_within_one_share, pct: true }
      ] };
      out.model.measures.forEach(function (m) {
        var scale = m.pct ? 1 : Math.max(m.of || 0, m.model, m.base), f = function (v) { return m.pct ? Math.round(v * 100) + "%" : String(v); };
        m.mText = f(m.model); m.bText = f(m.base); m.mW = m.model / scale * 100; m.bW = m.base / scale * 100;
      });
      out.model.bandText = Math.round(rp.band_coverage * 100) + "%";
    }
    // what the manager does: only the plan's own outputs
    var acts = [];
    if (P && ro.length) {
      var sum = P.rosterSummary(ro), partH = ro.filter(function (r) { return r.part_timers > 0; }).map(function (r) { return r.hour; });
      spans(partH).forEach(function (sp) { acts.push({ kind: "add", title: "Add a part-timer, " + hh(sp.from) + " to " + hh(sp.to), body: sum.part_timer_hours + " part-timer hour" + (sum.part_timer_hours === 1 ? "" : "s") + " to add", src: "Roster" }); });
      if (sum.over_rostered_hours) acts.push({ kind: "spare", title: "Crew to spare", body: sum.over_rostered_hours + " crew hour" + (sum.over_rostered_hours === 1 ? "" : "s") + " more than needed", src: "Roster" });
    }
    if (P && rows.length) {
      var bz = P.busiest(rows);
      if (bz) acts.push({ kind: "busy", title: "Busiest, " + hh(bz.from) + " to " + hh(bz.to), body: bz.orders + " orders forecast", src: "Forecast" });
      if (scenario !== "base") {
        var df = P.diff(rowsFor(data.forecast, "base"), rows);
        if (df.from !== null) acts.push({ kind: "event", title: "Mall event, " + hh(df.from) + " to " + hh(df.to), body: (df.extra_orders > 0 ? "+" : "") + df.extra_orders + " orders on a normal day", src: "Forecast" });
      }
    }
    out.actions = acts;
    return out;
  }

  var api = { DEMO_DATE: DEMO_DATE, more: more, liveFor: liveFor, ARRIVALS_MIN_GAP: ARRIVALS_MIN_GAP, text: text, MIN_FORECAST_FOR_PCT: MIN_FORECAST_FOR_PCT, board: board, live: live, arrivals: arrivals, whyRows: whyRows, forecastBetween: forecastBetween, rowsFor: rowsFor };
  g.LancarZoom = api;
  if (typeof document === "undefined") return;

  // ---------- the drawings: the 5G cell and the edge cloud's hall ----------
  var $ = function (s, r) { return (r || document).querySelector(s); };
  /* the 5G cell and the server hall, in the floor model's own projection.
     Same as the live twin: the plan turned 45 degrees, depth squashed to half, heights at 0.9.
     Faces: top, front (lit) and right (dark), the same three tones as the floor's furniture. */
  var TW = {
    top: "#ffffff", lit: "#ece5d6", dark: "#d6cdba",
    walk: "#dbd8d0", baseLit: "#cdc5b4", baseDark: "#b9b09c",
    machine: "#33302b", machineLit: "#4a463f", machineDark: "#24221e"
  };
  var ISO_C = Math.SQRT1_2, ISO_S = 1.2;
  function IP(x, y, z) { return [(x - y) * ISO_C * ISO_S, ((x + y) * ISO_C * 0.5 - (z || 0) * 0.9) * ISO_S]; }
  function isoScene(fid) {
    var parts = [], pts = [], soft = fid || "soft";
    function poly(list, fill, extra) {
      list.forEach(function (p) { pts.push(p); });
      parts.push('<polygon points="' + list.map(function (p) { return p[0].toFixed(2) + "," + p[1].toFixed(2); }).join(" ") +
        '" fill="' + fill + '" stroke="' + fill + '" stroke-width="0.7" stroke-linejoin="round"' + (extra || "") + '/>');
    }
    return {
      parts: parts, pts: pts, poly: poly,
      prism: function (q, z0, h, top, lit, dark) {
        var z1 = z0 + h, faces = [];
        for (var i = 0; i < 4; i++) {
          var A = q[i], B = q[(i + 1) % 4], nx = B[1] - A[1], ny = -(B[0] - A[0]);
          var cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2, mx = (A[0] + B[0]) / 2 - cx, my = (A[1] + B[1]) / 2 - cy;
          if (nx * mx + ny * my < 0) { nx = -nx; ny = -ny; }
          if (nx + ny > 0.001) faces.push([[IP(A[0], A[1], z0), IP(B[0], B[1], z0), IP(B[0], B[1], z1), IP(A[0], A[1], z1)], ny >= nx ? lit : dark]);
        }
        faces.forEach(function (f) { poly(f[0], f[1]); });
        poly(q.map(function (p) { return IP(p[0], p[1], z1); }), top);
      },
      box: function (x, y, w, d, z0, h, top, lit, dark) {
        var z1 = z0 + h;
        poly([IP(x, y + d, z0), IP(x + w, y + d, z0), IP(x + w, y + d, z1), IP(x, y + d, z1)], lit);
        poly([IP(x + w, y, z0), IP(x + w, y + d, z0), IP(x + w, y + d, z1), IP(x + w, y, z1)], dark);
        poly([IP(x, y, z1), IP(x + w, y, z1), IP(x + w, y + d, z1), IP(x, y + d, z1)], top);
      },
      shadow: function (x, y, w, d, z) {
        var q = [IP(x, y, z), IP(x + w, y, z), IP(x + w, y + d, z), IP(x, y + d, z)].map(function (p) { return [p[0], p[1] + 7]; });
        parts.push('<polygon points="' + q.map(function (p) { return p.join(","); }).join(" ") + '" fill="rgba(62,48,22,0.26)" filter="url(#' + soft + ')"/>');
        q.forEach(function (p) { pts.push([p[0], p[1] + 8]); });
      },
      line: function (a, b, stroke, wd) {
        pts.push(a, b);
        parts.push('<line x1="' + a[0].toFixed(2) + '" y1="' + a[1].toFixed(2) + '" x2="' + b[0].toFixed(2) + '" y2="' + b[1].toFixed(2) +
          '" stroke="' + stroke + '" stroke-width="' + wd + '" stroke-linecap="round"/>');
      },
      raw: function (s, extraPts) { parts.push(s); (extraPts || []).forEach(function (p) { pts.push(p); }); }
    };
  }
  function isoMount(svg, sc, pad, fid) {
    var xs = sc.pts.map(function (p) { return p[0]; }), ys = sc.pts.map(function (p) { return p[1]; });
    var x0 = Math.min.apply(null, xs) - pad, x1 = Math.max.apply(null, xs) + pad;
    var y0 = Math.min.apply(null, ys) - pad, y1 = Math.max.apply(null, ys) + pad;
    /* keep the model's centre line (x = 0) in the middle of the drawing, so it sits on the spine */
    var half = Math.max(-x0, x1);
    svg.setAttribute("viewBox", (-half).toFixed(1) + " " + y0.toFixed(1) + " " + (2 * half).toFixed(1) + " " + (y1 - y0).toFixed(1));
    svg.setAttribute("width", (2 * half).toFixed(0));
    svg.innerHTML = '<defs><filter id="' + (fid || "soft") + '" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="4"/></filter></defs>' + sc.parts.join("");
  }

  function drawIso() { mast(document.getElementById("iso-mast")); hall(document.getElementById("iso-hall")); }
  function mast(svg, fid) {
    var sc = isoScene(fid), H = 116;
    var K = { top: TW.top, lit: TW.lit, dark: TW.dark };
    sc.shadow(-40, -40, 80, 80, -6);
    sc.box(-40, -40, 80, 80, -6, 6, TW.walk, TW.baseLit, TW.baseDark);
    /* a low kerb round the site: back sides first */
    sc.box(-40, -40, 80, 2.5, 0, 4, K.top, K.lit, K.dark);
    sc.box(-40, -37.5, 2.5, 77.5, 0, 4, K.top, K.lit, K.dark);
    var foot = 15, head = 4;
    function at(sx, sy, z) { var r = foot + (head - foot) * z / H; return IP(sx * r, sy * r, z); }
    var lv = [0, 20, 40, 60, 80, 100, H];
    var back = "#8b877e", front = TW.machine;
    function face(a, b, col, wd) {
      for (var i = 0; i < lv.length; i++) sc.line(at(a[0], a[1], lv[i]), at(b[0], b[1], lv[i]), col, wd);
      for (var j = 0; j < lv.length - 1; j++) {
        sc.line(at(a[0], a[1], lv[j]), at(b[0], b[1], lv[j + 1]), col, wd * 0.85);
        sc.line(at(b[0], b[1], lv[j]), at(a[0], a[1], lv[j + 1]), col, wd * 0.85);
      }
    }
    sc.line(at(-1, -1, 0), at(-1, -1, H), back, 2);
    face([-1, -1], [1, -1], back, 1.3);
    face([-1, -1], [-1, 1], back, 1.3);
    /* three sector panels at 120 degrees round the head, on short arms */
    var SECT = [270, 30, 150];   /* degrees in plan: back, front-right, front-left */
    function panel(deg) {
      var a = deg * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a), tx = -uy, ty = ux;
      var r0 = 8, r1 = 11, hw = 4.5, z0 = 88, h = 26;
      sc.line(IP(ux * 3, uy * 3, z0 + 13), IP(ux * r0, uy * r0, z0 + 13), front, 1.4);
      sc.prism([[ux * r0 - tx * hw, uy * r0 - ty * hw], [ux * r1 - tx * hw, uy * r1 - ty * hw], [ux * r1 + tx * hw, uy * r1 + ty * hw], [ux * r0 + tx * hw, uy * r0 + ty * hw]], z0, h, TW.top, TW.lit, TW.dark);
    }
    panel(SECT[0]);
    face([-1, 1], [1, 1], front, 1.6);
    face([1, -1], [1, 1], front, 1.6);
    [[-1, 1], [1, -1], [1, 1]].forEach(function (c) { sc.line(at(c[0], c[1], 0), at(c[0], c[1], H), front, 2.4); });
    sc.line(IP(0, 0, H), IP(0, 0, H + 14), front, 2);
    panel(SECT[2]); panel(SECT[1]);
    /* the equipment cabinet at the foot */
    sc.box(17, 14, 15, 14, 0, 20, TW.top, TW.lit, TW.dark);
    sc.line(IP(22, 28, 3), IP(22, 28, 17), TW.dark, 0.8);
    var lp = IP(19.5, 28, 15);
    sc.raw('<circle class="led" cx="' + lp[0].toFixed(2) + '" cy="' + lp[1].toFixed(2) + '" r="1.4"/>');
    /* front kerbs last */
    sc.box(-37.5, 37.5, 77.5, 2.5, 0, 4, K.top, K.lit, K.dark);
    sc.box(37.5, -37.5, 2.5, 75, 0, 4, K.top, K.lit, K.dark);
    /* radio arcs leave each panel every 2 s */
    SECT.forEach(function (deg, k) {
      var a = deg * Math.PI / 180, ux = Math.cos(a), uy = Math.sin(a);
      var c = IP(ux * 12, uy * 12, 101), far = IP(ux * 40, uy * 40, 101);
      var sa = Math.atan2(far[1] - c[1], far[0] - c[0]), R = 20, sp = 0.7;
      var p1 = [c[0] + R * Math.cos(sa - sp), c[1] + R * Math.sin(sa - sp)], p2 = [c[0] + R * Math.cos(sa + sp), c[1] + R * Math.sin(sa + sp)];
      [0, 0.7].forEach(function (lag) {
        sc.raw('<path class="ring" style="transform-origin:' + c[0].toFixed(1) + 'px ' + c[1].toFixed(1) + 'px;animation-delay:' + (k * 0.12 + lag) + 's" d="M' +
          p1[0].toFixed(1) + " " + p1[1].toFixed(1) + " A" + R + " " + R + " 0 0 1 " + p2[0].toFixed(1) + " " + p2[1].toFixed(1) + '"/>');
      });
    });
    isoMount(svg, sc, 2, fid);
  }

  function hall(svg, fid) {
    var sc = isoScene(fid);
    var W = { top: "#ffffff", lit: "#fbf8f1", dark: "#e7e0d1" }, WH = 26;
    sc.shadow(-54, -44, 108, 88, -6);
    sc.box(-54, -44, 108, 88, -6, 6, TW.walk, TW.baseLit, TW.baseDark);
    sc.poly([IP(-50, -40, 0), IP(50, -40, 0), IP(50, 40, 0), IP(-50, 40, 0)], "#f4ead6");
    /* two low walls on the back sides, as the shop has */
    sc.box(-53, -43, 103, 3, 0, WH, W.top, W.lit, W.dark);
    sc.box(-53, -40, 3, 80, 0, WH, W.top, W.lit, W.dark);
    /* a blank sign plate, the cooling unit and a camera on the walls */
    sc.box(-34, -40, 24, 1.2, 9, 11, TW.top, TW.lit, TW.dark);
    sc.box(18, -40, 22, 6, 15, 8, "#f3f5f6", "#dde2e5", "#c4cace");
    [22, 27, 32].forEach(function (x) { sc.line(IP(x, -34, 16.5), IP(x + 3, -34, 16.5), "#6f777d", 0.9); });
    sc.box(-50, 22, 6, 6, WH - 9, 5, TW.machineLit, TW.machine, TW.machineDark);
    var cp = IP(-44, 25, WH - 6.5);
    var lights = ['<circle class="led" style="animation-duration:2.4s" cx="' + cp[0].toFixed(2) + '" cy="' + cp[1].toFixed(2) + '" r="1.2"/>'];
    /* two rows of four racks */
    var n = 0;
    [-28, 4].forEach(function (ry) {
      [-40, -23, -6, 11].forEach(function (rx) {
        var w = 13, d = 12, h = 30;
        sc.box(rx, ry, w, d, 0, h, TW.machineLit, TW.machine, TW.machineDark);
        [9, 17, 25].forEach(function (z) { sc.line(IP(rx + 6, ry + d, z), IP(rx + 12, ry + d, z), TW.machineLit, 1); });
        [6, 12, 18, 24].forEach(function (z, k) {
          var p = IP(rx + 3, ry + d, z);
          sc.raw('<circle class="led' + (k === 3 ? " cnt" : "") + '" style="animation-delay:-' + ((n * 1.1 + k * 0.7) % 3.2).toFixed(2) +
            's;animation-duration:' + (2.6 + ((n + k) % 3) * 0.6).toFixed(1) + 's" cx="' + p[0].toFixed(2) + '" cy="' + p[1].toFixed(2) + '" r="1.25"/>');
        });
        n++;
      });
    });
    sc.raw(lights.join(""));
    isoMount(svg, sc, 2, fid);
  }
  // for the second zoom level (zoom2.js): the same projection, faces and models
  api.iso = { IP: IP, isoScene: isoScene, isoMount: isoMount, TW: TW, mast: mast, hall: hall };

  // ---------- the view ----------
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var ARROW = '<svg class="zo-arr" width="22" height="10" aria-hidden="true"><path d="M1 5 H20 M16 1.5 L20 5 L16 8.5"/></svg>';

  function markup() {
    return '<header class="zo-top"><div class="nx-brand"><h1>Lancar</h1><p>In a rush, a café has one spare pair of hands. Lancar tells them where to stand.</p></div>' +
      '<div class="zo-nav"><button type="button" class="nx-btn" id="zo-again" aria-controls="zo2">Zoom out again</button><button type="button" class="nx-btn" id="zo-back">Back to the floor</button></div></header>' +
      '<main class="zo-stage" id="zo-stage">' +
      '<svg class="zo-spine" aria-hidden="true"><path id="zo-path" d=""/><g id="zo-dots"></g></svg><span class="zo-spine-lbl" id="zo-spine-lbl">four counts every 2 s</span>' +
      '<section class="zo-rail" id="zo-rail" aria-label="From the shop to the edge cloud, read from the bottom up">' +
      '<div class="zo-rail-top" id="zo-rail-top"></div><div class="zo-fill"></div>' +
      '<div class="zo-station" id="zo-st-hall"><div class="zo-obj"><svg class="zo-iso" id="iso-hall" aria-hidden="true"></svg></div>' +
      '<div class="zo-lbl"><h2>Edge cloud</h2><p>Video in, counts out.</p><p>Frames are dropped.</p></div></div>' +
      '<div class="zo-seg"></div>' +
      '<div class="zo-station"><div class="zo-obj"><svg class="zo-iso" id="iso-mast" aria-hidden="true"></svg></div>' +
      '<div class="zo-lbl"><h2>5G cell</h2><p>Video goes up.</p><p>Alerts come down.</p></div></div>' +
      '<div class="zo-seg"><span class="zo-seg-lbl">video, upstream</span></div>' +
      '<div class="zo-shop"><div class="zo-slot" id="zo-slot" aria-hidden="true"></div>' +
      '<div class="zo-shop-lbl"><h2>The shop</h2><p>Cameras with a SIM. No server here.</p></div>' +
      '<p class="zo-counts-h">What Lancar sees</p>' +
      '<dl class="zo-counts" aria-label="What Lancar sees: the latest counts from each zone">' +
      '<div><dt>Queue</dt><dd data-c="queue">–</dd></div><div><dt>Pick-up</dt><dd data-c="pickup">–</dd></div>' +
      '<div><dt>Seat A</dt><dd><span data-c="seat_a">–</span><small data-cap="seat_a"></small></dd></div>' +
      '<div><dt>Seat B</dt><dd><span data-c="seat_b">–</span><small data-cap="seat_b"></small></dd></div></dl></div>' +
      '<div class="zo-legend"><span><i class="video"></i>video</span><span><i class="up"></i>counts</span><span><i class="down"></i>alert</span></div>' +
      "</section>" +
      '<section class="zo-panel" id="zo-panel" aria-label="In the edge cloud: the forecast">' +
      '<div class="zo-scroll" id="zo-scroll" tabindex="0" aria-label="Forecast board, scrolls"><div class="zo-first">' +
      '<div class="zo-feed" id="zo-feed"><span class="zo-feed-lbl"><span class="zo-pulse" aria-hidden="true"></span><span data-f="lbl">Counts from the edge</span></span>' +
      '<span class="zo-feed-fig" data-f="orders-w">Arrivals this hour <b data-f="orders">–</b> <span data-f="ofc"></span></span>' +
      '<span class="zo-feed-fig" data-f="queue-w">Queue <b data-f="queue">–</b></span>' +
      '<span class="zo-feed-fig" data-f="age-w"></span><span class="zo-feed-fig zo-feed-sc" data-f="sc" hidden></span><span class="zo-tag">Simulated feed</span></div>' +
      '<div class="zo-between"><div class="zo-chips" id="zo-chips" role="group" aria-label="Forecast scenario"></div><div class="zo-date" id="zo-date"></div></div>' +
      '<div class="zo-kpis">' +
      '<div class="zo-kpi"><div class="k">Forecast peak</div><div class="v"><span data-k="peak"></span><small>per hour</small></div><div class="d" data-k="peak-d"></div><div class="now" data-k="peak-now"></div></div>' +
      '<div class="zo-kpi"><div class="k">Day total</div><div class="v"><span data-k="total"></span><small>orders</small></div><div class="d" data-k="total-d"></div><div class="now" data-k="total-now"></div></div>' +
      '<div class="zo-kpi"><div class="k">Crew needed at peak</div><div class="v"><span data-k="crew"></span><small>people</small></div><div class="d" data-k="crew-d"></div></div>' +
      '<div class="zo-kpi good"><div class="k">Rush hours caught</div><div class="v"><span data-k="test"></span><small data-k="test-u"></small></div><div class="d" data-k="test-d"></div></div>' +
      "</div>" +
      '<div class="zo-cols"><div class="zo-col" id="zo-colL"><div class="zo-card zo-chartcard" id="zo-chartcard"><div class="zo-card-hd"><div><h2>Hourly forecast</h2><div class="zo-hint" data-k="chart-hint"></div></div><div class="zo-row" data-k="badges"></div></div>' +
      '<div class="zo-card-bd fill"><div class="zo-chart" id="zo-chart"><svg id="zo-chart-svg" role="img" aria-label="Orders forecast for each hour, with the orders counted so far"></svg></div>' +
      '<div class="zo-fc-legend" id="zo-fc-legend"></div></div></div>' +
      '<div id="zo-moreL" class="zo-colmore"></div></div><div class="zo-col" id="zo-colR"><div class="zo-card"><div class="zo-card-hd"><h2 data-k="why-h">Why this forecast</h2></div>' +
      '<div class="zo-card-bd tight" id="zo-why"></div></div>' +
      '<div class="zo-card"><div class="zo-card-hd"><h2>Share of day</h2></div><div class="zo-card-bd tight"><div class="zo-prof" id="zo-prof"></div></div></div><div id="zo-moreR" class="zo-colmore"></div></div></div>' +
      '</div></div>' +
      '<div class="zo-loop" id="zo-loop" aria-live="polite"></div>' +
      "</section></main>";
  }

  function start(app) {
    var data = app.data || {}, why = g.LancarWhy, f = data.forecast;
    var root = document.getElementById("zo"), btn = document.getElementById("zo-open"), twin = document.getElementById("nx-twin");
    if (!root || !btn || !twin || !f || !f.rows) { if (btn) btn.hidden = true; return; }
    var lunch = /[?&]curve=lunch\b/.test(window.location.search); // the hand-made lunch curve is not the forecast
    var seconds = g.LancarRules.seconds;
    root.innerHTML = markup();
    var scenario = "base", B = board(data, why, scenario);
    var health = { unknown: {}, blind: false };
    app.bus.subscribe("feed-health", function (h) { if (h) health = h; });

    // ---------- counting orders: walk-ins counted joining the queue, plus app orders placed ----------
    var samples = [], openS = null, lastN = null, latestS = null;
    function onZone(msg) {
      var st = app.sim.state();
      if (openS === null) openS = st.now_s - st.step * STEP_S;
      var n = arrivals(msg.zones, st, app.sim.metrics()), s = seconds(msg.t);
      if (n === null) return;
      latestS = s;
      if (n !== lastN || !samples.length) { samples.push({ s: s, n: n }); lastN = n; }
      upDot();
    }
    app.bus.subscribe("zone-state", onZone);
    app.bus.subscribe("alert", function () { if (isOut) downDot(); });

    // ---------- iso drawings ----------
    drawIso();

    // ---------- the zoom ----------
    var isOut = false, timer = 0, back = $("#zo-back", root), slot = $("#zo-slot", root);
    var covered = [document.querySelector(".nx-top"), document.querySelector(".nx-score"), document.querySelector(".nx-try"),
      document.querySelector(".nx-foot"), document.querySelector(".nx-devices")];
    var inside = [".nx-twin-head", ".nx-twin-side", ".nx-twin-tools", ".nx-cam-thumbs", ".nx-cams"].map(function (s) { return twin.querySelector(s); });
    function setInert(on) {
      covered.concat(inside).forEach(function (el) { if (!el) return; if (on) el.setAttribute("inert", ""); else el.removeAttribute("inert"); });
    }
    function touring() { return document.body.classList.contains("touring") || !!(app.tour && app.tour.running && app.tour.running()); }
    function base() {
      var old = twin.style.transform, cls = twin.classList.contains("zo-anim");
      twin.classList.remove("zo-anim"); twin.style.transform = "none";
      var r = twin.getBoundingClientRect();
      twin.style.transform = old; if (cls) twin.classList.add("zo-anim");
      return r;
    }
    // The floor model's own box inside the canvas, in CSS pixels: the drawn pixels, not the empty margin.
    var canvas = twin.querySelector("canvas"), box = null;
    function modelBox() {
      var w = canvas.width, h = canvas.height, k = canvas.clientWidth / w, d;
      try { d = canvas.getContext("2d").getImageData(0, 0, w, h).data; } catch (e) { return { x: 0, y: 0, w: canvas.clientWidth, h: canvas.clientHeight }; }
      var x0 = w, x1 = -1, y0 = h, y1 = -1;
      for (var y = 0; y < h; y++) for (var x = 0, i = y * w * 4 + 3; x < w; x++, i += 4) if (d[i] > ALPHA_MIN) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; y1 = y; }
      if (x1 < 0) return { x: 0, y: 0, w: canvas.clientWidth, h: canvas.clientHeight };
      return { x: x0 * k, y: y0 * k, w: (x1 - x0 + 1) * k, h: (y1 - y0 + 1) * k };
    }
    function fitSlot() { if (!box) box = modelBox(); slot.style.height = (slot.offsetWidth * box.h / box.w).toFixed(1) + "px"; }
    function lvl2() { return g.LancarZoom.level2 && g.LancarZoom.level2.open() ? g.LancarZoom.level2 : null; }
    function target(b) {
      var t = (lvl2() ? lvl2().slot() : slot).getBoundingClientRect(), s = t.width / box.w;
      return "translate(" + (t.left - b.left - box.x * s).toFixed(1) + "px," + (t.top - b.top - box.y * s).toFixed(1) + "px) scale(" + s.toFixed(4) + ")";
    }
    function layout() { var b = base(); box = null; fitSlot(); layoutSpine(); layoutSpine(); twin.style.transform = target(b); fitBoard(); }
    function setOut(out, animate) {
      if (out === isOut) return;
      if (out && (touring() || window.innerWidth < MIN_WIDTH)) return;
      clearTimeout(timer);
      var anim = animate && !reduce;
      isOut = out;
      btn.setAttribute("aria-pressed", out ? "true" : "false");
      if (out) {
        if (g.LancarSheets && g.LancarSheets.current()) g.LancarSheets.close();
        if (g.LancarCamView && g.LancarCamView.close) g.LancarCamView.close();
        var menu = document.getElementById("nx-menu"); if (menu && !menu.hidden) document.body.click();
        var b = base();
        root.hidden = false; root.setAttribute("aria-hidden", "false");
        root.classList.toggle("zo-anim", anim);
        void root.offsetWidth;
        document.body.classList.add("zo-out");
        setInert(true);
        render(true);
        box = null; fitSlot(); fitBoard(); layoutSpine(); layoutSpine();
        twin.classList.toggle("zo-anim", anim);
        twin.style.transform = target(b);
        drawChart();
        back.focus({ preventScroll: true });
        if (anim) { document.body.classList.add("zo-zooming"); timer = setTimeout(function () { document.body.classList.remove("zo-zooming"); }, ZOOM_MS + 20); }
      } else {
        if (lvl2()) lvl2().close(anim, true); // straight from level 2 to the floor: no stop at level 1's slot
        clearDots();
        root.classList.toggle("zo-anim", anim);
        twin.classList.toggle("zo-anim", anim);
        document.body.classList.remove("zo-out");
        root.setAttribute("aria-hidden", "true");
        twin.style.transform = "";
        setInert(false);
        btn.focus({ preventScroll: true });
        var done = function () { if (!isOut) { root.hidden = true; twin.classList.remove("zo-anim"); document.body.classList.remove("zo-zooming"); } };
        if (anim) { document.body.classList.add("zo-zooming"); timer = setTimeout(done, ZOOM_MS + 20); } else done();
      }
    }
    btn.addEventListener("click", function (e) { e.stopPropagation(); setOut(true, true); });
    back.addEventListener("click", function () { setOut(false, true); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && isOut) { e.preventDefault(); if (lvl2()) lvl2().close(true); else setOut(false, true); } });
    var play = document.getElementById("play");
    if (play) play.addEventListener("click", function () { if (isOut) setOut(false, false); });
    window.addEventListener("resize", function () {
      if (isOut && window.innerWidth < MIN_WIDTH) { setOut(false, false); var more = document.getElementById("nx-more"); if (more) more.focus({ preventScroll: true }); }
      else if (isOut) layout();
    });
    // The guided run keeps the floor: no zoom while it runs.
    function guard() {
      var t = touring();
      if (btn.hidden !== t) btn.hidden = t;
      if (t && isOut) setOut(false, false);
    }
    guard();
    setInterval(guard, 250);

    // ---------- the spine and its dots ----------
    var scroller = $("#zo-scroll", root);
    var path = $("#zo-path", root), pathLen = 0, hallLen = 0, stage = $("#zo-stage", root), feedEl = $("#zo-feed", root), dotsG = $("#zo-dots", root), moving = [], lastDot = 0;
    function layoutSpine() {
      var st = stage.getBoundingClientRect(), fd0 = feedEl.getBoundingClientRect(), sl = slot.getBoundingClientRect(), up = scroller.scrollTop;
      var fd = { top: fd0.top + up, bottom: fd0.bottom + up, height: fd0.height, left: fd0.left };
      var turnY = fd.top + fd.height / 2 - st.top;
      $("#zo-rail-top", root).style.height = Math.max(0, Math.round(fd.bottom - st.top + 14)) + "px";
      var x = sl.left + sl.width / 2 - st.left, y0 = sl.top - st.top, xEnd = fd.left - st.left, r = 10;
      path.setAttribute("d", "M" + x + " " + y0 + " V" + (turnY + r) + " Q" + x + " " + turnY + " " + (x + r) + " " + turnY + " H" + xEnd);
      pathLen = path.getTotalLength();
      var hall = $("#iso-hall", root).getBoundingClientRect(), lbl = $("#zo-spine-lbl", root);
      hallLen = Math.max(0, Math.min(pathLen, y0 - (hall.top + hall.height / 2 - st.top)));
      lbl.style.left = Math.round(hall.right - st.left + 8) + "px"; lbl.style.top = Math.round(turnY - 17) + "px";
    }
    function feedOk() { return app.dash.feed() !== "lost" && !Object.keys(health.unknown || {}).length; }
    function sendDot(kind, from, to, ms, delay) {
      if (reduce || !pathLen || !isOut) return;
      var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("r", kind === "down" ? 4 : kind === "video" ? 2.6 : 3.2);
      c.setAttribute("class", kind);
      c.setAttribute("visibility", "hidden"); // until it starts moving
      dotsG.appendChild(c);
      moving.push({ el: c, kind: kind, from: from, to: to, t0: performance.now() + (delay || 0), ms: ms });
    }
    function upDot() {
      if (!isOut || !feedOk()) return;
      var now = performance.now();
      if (now - lastDot < DOT_GAP_MS) return;
      lastDot = now;
      if (feedEl.getAttribute("data-feed") !== "fresh") render(false);
      sendDot("video", 0, hallLen, 900, 0);
      sendDot("up", hallLen, pathLen, 800, 900);
    }
    function downDot() { sendDot("down", pathLen, 0, 1700, 0); }
    function clearDots() { moving.forEach(function (d) { d.el.remove(); }); moving = []; }
    function dotFrame(now) {
      if (moving.length && !feedOk()) { for (var k = moving.length - 1; k >= 0; k--) if (moving[k].kind !== "down") { moving[k].el.remove(); moving.splice(k, 1); } }
      for (var i = moving.length - 1; i >= 0; i--) {
        var d = moving[i], p = (now - d.t0) / d.ms;
        if (p < 0) continue;
        p = Math.min(1, p);
        var pt = path.getPointAtLength(d.from + (d.to - d.from) * p);
        d.el.setAttribute("cx", pt.x); d.el.setAttribute("cy", pt.y); d.el.removeAttribute("visibility");
        if (p >= 1) { d.el.remove(); moving.splice(i, 1); }
      }
      window.requestAnimationFrame(dotFrame);
    }
    window.requestAnimationFrame(dotFrame);

    // ---------- the board ----------
    function set(el, text, flash) {
      if (!el || el.textContent === text) return;
      var had = el.textContent !== "";
      el.textContent = text;
      if (!flash || !had || reduce) return;
      el.classList.remove("zo-fade"); el.classList.add("zo-flash");
      void el.offsetWidth;
      el.classList.remove("zo-flash"); el.classList.add("zo-fade");
    }
    // page element (data-k) -> field of text(): the page shows only what the tested function returns
    var BIND = { peak: "peak", "peak-d": "peakD", total: "total", "total-d": "totalD", crew: "crew", "crew-d": "crewD", test: "test", "test-u": "testU", "test-d": "testD", "chart-hint": "chartHint" };
    function k(name) { return root.querySelector('[data-k="' + name + '"]'); }
    function chips() {
      var box = $("#zo-chips", root);
      box.innerHTML = B.scenarios.map(function (sc) {
        var tip = sc === "mall_event" && f.note_mall_event ? ' title="' + esc(f.note_mall_event) + '"' : "";
        return '<button type="button" class="zo-chip' + (sc === scenario ? " active" : "") + '" data-sc="' + esc(sc) + '" aria-pressed="' + (sc === scenario) + '"' + tip + ">" + esc(NAMES[sc] || sc.replace("_", " ")) + "</button>";
      }).join("");
    }
    $("#zo-chips", root).addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-sc]");
      if (!b) return;
      scenario = b.getAttribute("data-sc");
      B = board(data, why, scenario);
      render(true);
    });
    function dateLine() {
      var p = DEMO_DATE.split("-"), d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
      var day = d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).replace(",", "");
      return "<b>" + esc(day) + "</b> · " + hh(B.first) + " to " + hh(B.last + 1);
    }
    function staticBlocks() {
      chips();
      $("#zo-date", root).innerHTML = dateLine();
      Object.keys(BIND).forEach(function (key) { if (T[BIND[key]] != null) set(k(key), T[BIND[key]]); });
      var max = 0; B.shares.forEach(function (x) { max = Math.max(max, x.share); });
      $("#zo-prof", root).innerHTML = B.shares.map(function (x) {
        return '<div><span class="h">' + pad(x.hour) + '</span><span class="zo-track"><span class="zo-fill-bar' + (x.rush ? " hot" : "") + '" style="width:' + (x.share / max * 100).toFixed(1) + '%"></span></span><span class="p">' + (x.share * 100).toFixed(1) + "%</span></div>";
      }).join("");
      $("#zo-fc-legend", root).innerHTML = '<span><i style="background: var(--ok)"></i>Forecast</span><span><i style="background: rgba(28, 107, 58, 0.16)"></i>Band</span>' +
        '<span><i class="ln dash" style="border-color: var(--spill)"></i>Rush ' + B.rush + "+</span>" +
        '<span><i class="ln dash" style="border-color: #b77400"></i>Now</span>' +
        (lunch ? "" : '<span class="live"><i class="dot" style="background: var(--accent)"></i>Arrivals</span><span class="live"><i class="dot hollow"></i>Part hour</span><span><i class="ln" style="border-color: var(--ok)"></i>Part-hour forecast</span>');
    }

    var L = null, nowS = null, T = null;
    function compute() {
      nowS = app.now();
      if (lunch || openS === null) { L = null; T = text(B, null, nowS); return; }
      L = liveFor(f, openS, latestS, samples);
      T = text(B, L, nowS);
    }
    function feedBlock() {
      var msg = app.dash.latest(), feed = app.dash.feed();
      var age = msg ? Math.max(0, Math.round(nowS - seconds(msg.t))) : 0;
      var blocked = Object.keys(health.unknown || {});
      var state = feed === "lost" ? "lost" : blocked.length ? "blocked" : "fresh";
      if (feedEl.getAttribute("data-feed") !== state) feedEl.setAttribute("data-feed", state);
      set(root.querySelector('[data-f="lbl"]'), state === "lost" ? "Feed lost · alerts held" : state === "blocked" ? ZONE_TITLE[blocked[0]] + " camera blocked" : "Counts from the edge");
      set(root.querySelector('[data-f="age-w"]'), state === "lost" ? "Last counts " + age + " s old" : "Updated " + Math.max(STEP_S, age) + " s ago");
      set(root.querySelector('[data-f="orders"]'), T.stripHour || "–", true);
      set(root.querySelector('[data-f="ofc"]'), T.stripFc ? "· " + T.stripFc : "");
      root.querySelector('[data-f="orders-w"]').hidden = !T.stripHour;
      // a scenario pressed on the floor changes the arrivals for a known reason: say so (the page's own wording)
      var sst = app.sim.state(), scEl = root.querySelector('[data-f="sc"]');
      scEl.hidden = !sst.scenarios.length;
      set(scEl, sst.scenarios.length ? "Shop: arrivals x" + sst.rate_multiplier.toFixed(1) + " (" + sst.scenarios.map(function (x) { return x.name.replace("_", " "); }).join(", ") + ")" : "");
      var q = null, z = {};
      if (msg) msg.zones.forEach(function (x) { z[x.id] = x; });
      q = z.queue;
      set(root.querySelector('[data-f="queue"]'), q && state !== "lost" ? String(q.people) : "?", true);
      ["queue", "pickup", "seat_a", "seat_b"].forEach(function (id) {
        var el = root.querySelector('[data-c="' + id + '"]'), cap = root.querySelector('[data-cap="' + id + '"]');
        var unknown = state === "lost" || !!(health.unknown || {})[id];
        set(el, z[id] && !unknown ? String(z[id].people) : "?", true);
        if (cap && z[id]) set(cap, "/" + z[id].seats);
      });
    }
    function liveLines() {
      var pk = k("peak-now"), tt = k("total-now");
      pk.hidden = !T.peakNow; tt.hidden = !T.totalNow;
      if (T.peakNow) set(pk, T.peakNow, true);
      if (T.totalNow) set(tt, T.totalNow, true);
    }
    function whyBlock() {
      var html = "";
      if (T.liveVal) html += '<div class="zo-stat live"><span>' + esc(T.liveLbl) + '<br><span class="small">from live counts</span></span><span data-k="live">' + esc(T.liveVal) + "</span></div>";
      T.whyRows.forEach(function (r) { html += '<div class="zo-stat"><span>' + esc(r[0]) + "</span><span>" + esc(r[1]) + "</span></div>"; });
      if (T.whyNote) html += '<p class="zo-why-note">' + esc(T.whyNote) + "</p>";
      set(k("why-h"), T.whyHead);
      var box = $("#zo-why", root), old = box.querySelector('[data-k="live"]'), oldText = old ? old.textContent : null;
      if (box.getAttribute("data-html") !== html) {
        box.innerHTML = html; box.setAttribute("data-html", html);
        var nw = box.querySelector('[data-k="live"]');
        if (nw && oldText !== null && oldText !== nw.textContent && !reduce) { nw.classList.add("zo-flash"); void nw.offsetWidth; nw.classList.remove("zo-flash"); nw.classList.add("zo-fade"); }
      }
    }
    var STATUS = { waiting: "Waiting", missed: "No answer, passed on", resolved: "No longer needed" };
    function loopBlock() {
      var recs = app.dash.records().filter(function (r) { return r.kind === "alert"; }), r = recs[recs.length - 1], box = $("#zo-loop", root), html;
      if (!r) html = '<span class="zo-step quiet">No alert yet</span>';
      else {
        var a = r.alert, ans = r.status === "on_it" ? "On it" + (r.response_s != null ? " in " + Math.round(r.response_s) + " s" : "") : STATUS[r.status] || r.status;
        html = '<span class="zo-step ask"><b>' + esc(String(a.t).slice(11, 16)) + "</b> " + esc(a.why) + "</span>" + ARROW +
          '<span class="zo-step who"><b>To ' + esc(a.to) + "</b>" + (a.who_why ? " " + esc(a.who_why) : "") + "</span>" + ARROW +
          '<span class="zo-step sent' + (r.status === "waiting" ? " on" : "") + '">' + esc(ans) + "</span>";
      }
      if (box.getAttribute("data-html") !== html) { box.innerHTML = html; box.setAttribute("data-html", html); }
    }
    function badges() {
      var html = '<span class="zo-badge ok">peak ' + hh(B.peak.hour) + " · " + B.peak.orders + "</span>";
      if (T.badgeNow) html += '<span class="zo-badge">' + esc(T.badgeNow) + "</span>";
      var box = k("badges");
      if (box.getAttribute("data-html") !== html) { box.innerHTML = html; box.setAttribute("data-html", html); }
    }
    function drawChart() {
      var svg = $("#zo-chart-svg", root), box = $("#zo-chart", root).getBoundingClientRect();
      if (!box.width) return;
      var W = Math.max(200, box.width), H = Math.max(100, box.height), P = { l: 34, r: 10, t: 14, b: 22 }, iw = W - P.l - P.r, ih = H - P.t - P.b;
      var h0 = B.first, h1 = B.last + 1, top = B.rush;
      B.rows.forEach(function (r) { top = Math.max(top, r.high, r.orders); });
      var Ls = B.scenario === "base" ? L : null;
      if (Ls) Ls.hours.forEach(function (x) { top = Math.max(top, x.n); });
      var tick = top > 120 ? 40 : top > 60 ? 20 : 10, maxY = Math.ceil(top * 1.06 / tick) * tick;
      var X = function (h) { return P.l + (h - h0) / (h1 - h0) * iw; }, Y = function (v) { return P.t + ih - v / maxY * ih; };
      var o = ['<g class="zo-axis">'];
      for (var v = 0; v <= maxY; v += tick) {
        o.push('<line class="zo-grid' + (v === 0 ? " strong" : "") + '" x1="' + P.l + '" y1="' + Y(v) + '" x2="' + (W - P.r) + '" y2="' + Y(v) + '"/><text x="' + (P.l - 6) + '" y="' + (Y(v) + 3) + '" text-anchor="end">' + v + "</text>");
      }
      for (var h = h0; h <= h1; h += 2) o.push('<text x="' + X(h) + '" y="' + (H - 6) + '" text-anchor="middle">' + pad(h) + "</text>");
      o.push("</g>");
      var mid = function (r) { return X(r.hour + 0.5).toFixed(1); };
      var up = B.rows.map(function (r) { return mid(r) + "," + Y(r.high).toFixed(1); }), dn = B.rows.map(function (r) { return mid(r) + "," + Y(r.low).toFixed(1); }).reverse();
      o.push('<polygon points="' + up.concat(dn).join(" ") + '" fill="rgba(28, 107, 58, 0.16)"/>');
      o.push('<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + Y(B.rush) + '" y2="' + Y(B.rush) + '" stroke="#bf2a16" stroke-width="1.2" stroke-dasharray="5 4"/>');
      o.push('<polyline points="' + B.rows.map(function (r) { return mid(r) + "," + Y(r.orders).toFixed(1); }).join(" ") + '" fill="none" stroke="#1c6b3a" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>');
      B.rows.forEach(function (r) { o.push('<circle cx="' + mid(r) + '" cy="' + Y(r.orders).toFixed(1) + '" r="3.4" fill="' + (r.orders >= B.rush ? "#bf2a16" : "#1c6b3a") + '" stroke="#fbfaf6" stroke-width="1.4"/>'); });
      if (nowS != null && nowS >= h0 * 3600 && nowS <= h1 * 3600) {
        var nx = X(nowS / 3600).toFixed(1), right = nowS / 3600 > h0 + (h1 - h0) * 0.8;
        o.push('<line x1="' + nx + '" y1="' + P.t + '" x2="' + nx + '" y2="' + (P.t + ih) + '" stroke="#b77400" stroke-width="1.5" stroke-dasharray="3 3"/>');
        o.push('<text x="' + (+nx + (right ? -4 : 4)) + '" y="' + (P.t + 9) + '" text-anchor="' + (right ? "end" : "start") + '" class="zo-now">now ' + hhmm(nowS) + "</text>");
      }
      if (Ls) Ls.hours.forEach(function (x) {
        if (x.partial) { var cx = X(x.hour + 0.5); o.push('<line x1="' + (cx - 8).toFixed(1) + '" x2="' + (cx + 8).toFixed(1) + '" y1="' + Y(x.forecast).toFixed(1) + '" y2="' + Y(x.forecast).toFixed(1) + '" stroke="#1c6b3a" stroke-width="2" data-part-forecast="' + x.forecast.toFixed(1) + '"/>'); }
        o.push('<circle cx="' + X(x.hour + 0.5).toFixed(1) + '" cy="' + Y(x.n).toFixed(1) + '" r="3.4" ' + (x.partial ? 'fill="#fbfaf6" stroke="#1d4fc4" stroke-width="1.6"' : 'fill="#1d4fc4" stroke="#fbfaf6" stroke-width="1.4"') + ' data-hour="' + x.hour + '" data-n="' + x.n + '"/>');
      });
      svg.setAttribute("viewBox", "0 0 " + W + " " + H);
      svg.innerHTML = o.join("");
    }
    function seatsNow() {
      var msg = app.dash.latest(), c = {};
      if (!msg) return null;
      msg.zones.forEach(function (z) { if (z.seats) c[z.id] = z.seats; });
      return c.seat_a && c.seat_b ? c : null;
    }
    function card(title, hint, body, badge) {
      return '<div class="zo-card"><div class="zo-card-hd"><div><h2>' + esc(title) + "</h2>" + (hint ? '<div class="zo-hint">' + esc(hint) + "</div>" : "") + "</div>" +
        (badge ? '<span class="zo-badge">' + esc(badge) + "</span>" : "") + '</div><div class="zo-card-bd">' + body + "</div></div>";
    }
    var moreKey = null;
    function moreBlocks() {
      var hour = Math.floor((nowS || 0) / 3600), key = scenario + "|" + hour + "|" + !!seatsNow();
      if (key === moreKey) return;
      moreKey = key;
      var M = more(data, g.LancarDayGrid, scenario, seatsNow()), normal = scenario !== "base" ? "Normal day" : null, h = "";
      var gridH = "", rosterH = "", seatsH = "", energyH = "", modelH = "", actsH = "";
      if (M.grid) {
        gridH = '<div class="zo-tscroll"><table class="zo-heat"><thead><tr><th></th>' + M.grid.hours.map(function (x) { return "<th" + (x === hour ? ' class="now"' : "") + ">" + pad(x) + "</th>"; }).join("") + "</tr></thead><tbody>" +
          M.grid.zones.map(function (z) {
            return "<tr><th>" + esc(z.name) + "</th>" + z.cells.map(function (c, i) {
              return "<td" + (M.grid.hours[i] === hour ? ' class="now"' : "") + ' style="background:rgba(196,62,16,' + (0.06 + 0.84 * c.a).toFixed(2) + ");color:" + (c.a > 0.6 ? "#fff" : "inherit") + '">' + c.v.toFixed(1) + "</td>";
            }).join("") + "</tr>";
          }).join("") + "</tbody></table></div>";
        gridH = card("Where it gets crowded", "Mean people, " + M.grid.days + " simulated days", gridH, normal);
      }
      if (M.roster.length) {
        rosterH = '<table class="zo-roster"><thead><tr><th>Hour</th><th>Orders</th><th>Crew</th><th>Need</th><th>Change</th></tr></thead><tbody>' +
          M.roster.map(function (r) {
            var dots = "";
            for (var i = 0; i < Math.max(r.planned, r.needed); i++) dots += '<i class="' + (i < Math.min(r.planned, r.needed) ? "on" : i < r.planned ? "spare" : "add") + '"></i>';
            return "<tr" + (r.hour === hour ? ' class="now"' : "") + "><td>" + esc(r.cells[0]) + "</td><td>" + esc(r.cells[1]) + '</td><td class="dots">' + dots + "</td><td>" + esc(r.cells[2]) + '</td><td class="' + (r.part ? "add" : "") + '">' + esc(r.cells[3]) + "</td></tr>";
          }).join("") + "</tbody></table>";
        rosterH = card("Suggested roster", null, rosterH);
      }
      if (M.seats) {
        seatData = M.seats;
        var S = M.seats, svg = '<div class="zo-seatbox" id="zo-seatbox"></div>' +
          '<div class="zo-fc-legend"><span><i style="background: rgba(28, 107, 58, 0.55)"></i>Seating A, ' + S.capA + '</span><span><i style="background: rgba(29, 79, 196, 0.35)"></i>Seating B, ' + S.capB + '</span></div>';
        seatsH = card("Seats in use", "Mean people seated, " + S.days + " simulated days", svg, normal);
      }
      if (M.energy) {
        var E = M.energy, row = function (l, v) { return '<div class="zo-stat"><span>' + esc(l) + "</span><span>" + esc(v) + "</span></div>"; };
        energyH = card("What closing a quiet zone is worth", E.runs ? "Median of " + E.runs + " simulated days" : null,
          E.rows.map(function (x) { return row(x[0], x[1]); }).join(""), normal);
      }
      if (M.model) {
        var Mo = M.model;
        modelH = '<div class="zo-mk"><span></span><span class="key m">Model</span><span class="key b">Last week</span></div>' + Mo.measures.map(function (m) {
          return '<div class="zo-mrow"><span class="l">' + esc(m.label) + (m.lower ? ' <small>lower is better</small>' : "") + "</span>" +
            '<span class="bars"><i class="m" style="width:' + m.mW.toFixed(1) + '%"></i><i class="b" style="width:' + m.bW.toFixed(1) + '%"></i></span>' +
            '<span class="v"><b>' + esc(m.mText) + "</b> " + esc(m.bText) + "</span></div>";
        }).join("") + '<div class="zo-stat"><span>Inside the band</span><span>' + esc(Mo.bandText) + "</span></div>";
        modelH = card("Model check", Mo.days + " test days", modelH);
      }
      if (M.actions.length) {
        actsH = card("For the manager", null, M.actions.map(function (x) {
          return '<div class="zo-act ' + x.kind + '"><div class="h">' + esc(x.title) + '</div><div class="b">' + esc(x.body) + '<span class="src">' + esc(x.src) + "</span></div></div>";
        }).join(""));
      }
      // two independent columns: each card sits right under the one above it
      $("#zo-moreL", root).innerHTML = gridH + seatsH + modelH;
      $("#zo-moreR", root).innerHTML = rosterH + energyH + actsH;
      fitBoard();
    }
    var seatData = null, SEAT_MIN = 110, SEAT_MAX = 300, PAD_MAX = 6;
    function drawSeats(hpx) {
      var boxEl = $("#zo-seatbox", root), S = seatData;
      if (!boxEl || !S) return;
      boxEl.style.height = hpx + "px";
      var Wd = Math.max(200, boxEl.clientWidth), Hd = hpx, L0 = 24, Bt = 18, n = S.hours.length;
      // the axis stops a little above the busiest hour; the capacity is a label, so the shape fills the plot
      var top = S.peak * 1.25, step = top > 8 ? 4 : 2;
      var X = function (i) { return L0 + i / (n - 1) * (Wd - L0 - 6); }, Y = function (v) { return Hd - Bt - v / top * (Hd - Bt - 8); };
      var a = S.a.map(function (v, i) { return X(i).toFixed(1) + "," + Y(v).toFixed(1); });
      var ab = S.ab.map(function (v, i) { return X(i).toFixed(1) + "," + Y(v).toFixed(1); });
      var o = [];
      for (var v = 0; v <= top; v += step) o.push('<line x1="' + L0 + '" x2="' + (Wd - 6) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" class="zo-grid"/><text x="' + (L0 - 5) + '" y="' + (Y(v) + 3) + '" text-anchor="end" class="zo-svgt">' + v + "</text>");
      boxEl.innerHTML = '<svg class="zo-seats" viewBox="0 0 ' + Wd + " " + Hd + '" width="' + Wd + '" height="' + Hd + '" role="img" aria-label="Seats in use, Seating A and B">' + o.join("") +
        '<polygon points="' + X(0) + "," + Y(0) + " " + a.join(" ") + " " + X(n - 1) + "," + Y(0) + '" fill="rgba(28, 107, 58, 0.55)"/>' +
        '<polygon points="' + a.join(" ") + " " + ab.slice().reverse().join(" ") + '" fill="rgba(29, 79, 196, 0.35)"/>' +
        '<text x="' + (Wd - 6) + '" y="10" text-anchor="end" class="zo-svgt">' + S.cap + " seats</text>" +
        S.hours.map(function (x, i) { return i % 2 ? "" : '<text x="' + X(i) + '" y="' + (Hd - 4) + '" text-anchor="middle" class="zo-svgt">' + pad(x) + "</text>"; }).join("") + "</svg>";
    }
    // The chart fills the first screen; then the two columns are evened out by the seats chart (left)
    // or the roster's row height (right), within sensible limits.
    function fitBoard() {
      var sc = $("#zo-scroll", root), cc = $("#zo-chartcard", root), colL = $("#zo-colL", root), colR = $("#zo-colR", root);
      if (!sc || !cc || !sc.clientHeight) return;
      cc.style.height = Math.max(260, sc.clientHeight - cc.offsetTop) + "px";
      root.style.setProperty("--zo-rowpad", "0px");
      drawSeats(SEAT_MIN);
      var diff = colR.offsetHeight - colL.offsetHeight;
      if (diff > 0) {
        var add = Math.min(diff, SEAT_MAX - SEAT_MIN);
        drawSeats(SEAT_MIN + add);
      } else if (diff < 0) {
        var rows = root.querySelectorAll(".zo-roster tbody tr").length || 1;
        root.style.setProperty("--zo-rowpad", Math.min(PAD_MAX, -diff / rows / 2).toFixed(2) + "px");
      }
      drawChart();
    }
    function render(all) {
      compute();
      if (all) { staticBlocks(); moreKey = null; }
      moreBlocks();
      feedBlock(); liveLines(); whyBlock(); loopBlock(); badges(); drawChart();
    }
    setInterval(function () { if (isOut) render(false); }, RENDER_MS);

    if (window.innerWidth >= MIN_WIDTH) btn.hidden = touring();
    g.LancarZoom.view = { out: function () { return isOut; }, setOut: setOut, figures: function () { return { board: B, live: L }; },
      // for the second level: the floor's own box and the move to a slot, the same technique as this level
      retarget: function (animate) { twin.classList.toggle("zo-anim", !!animate && !reduce); var b = base(); if (!box) box = modelBox(); twin.style.transform = target(b); },
      modelBox: function () { if (!box) box = modelBox(); return box; }, health: function () { return health; }, touring: touring, MIN_WIDTH: MIN_WIDTH };
  }

  (function wait() { if (window.LancarApp && window.LancarRules) start(window.LancarApp); else window.requestAnimationFrame(wait); })();
})(typeof window !== "undefined" ? window : this);
