/* Zoom out again: the whole loop on one screen. Five stations, the same five steps as the
   "How it works" sheet (sheets.js how()), each a model in the floor's projection with one live card.
   The wiring is drawn as the code runs: the counts go into Compare and Decide; the forecast joins at
   Compare (arrivals against the forecast) and feeds the roster and the pre-cool, never the job.
   The text logic is pure, so web/tests/check-zoom.js can test it. */
(function (g) {
  "use strict";

  // Copied from sheets.js how(), word for word; check-zoom.js keeps the two equal.
  var HOW = {
    head: "One loop, every 2 seconds",
    steps: [
      ["Sense", "Cameras send video over 5G. AI at the edge turns it into four counts. A fifth camera outside counts who walks on."],
      ["Forecast", "Orders for each hour, from a model trained on real café sales."],
      ["Compare", "Live arrivals against the forecast. Each zone against its limit."],
      ["Decide", "One job for one person, with the reason. No job when the bar is at its limit or the counts are old."],
      ["Act", "The watch buzzes. The result is read from the same counts."]
    ],
    real: ["The forecast: public café sales, tested on unseen days", "The decision rules: the same code runs the 30 mornings", "The alert to a real phone"],
    simulated: ["The shop and its customers", "The cameras, the 5G link and the edge AI", "The air-conditioning and the lights"]
  };
  var SHOW_STRIP = true;          // the Real | Simulated strip under the stations; false removes it
  var SPARK_S = 30 * 60;          // the sparklines show the last 30 simulated minutes
  var ZONES = ["queue", "pickup", "seat_a", "seat_b"];
  var ZONE_SHORT = { queue: "Queue", pickup: "Pick-up", seat_a: "Seat A", seat_b: "Seat B" };
  var ZONE_TITLE = { queue: "Queue", pickup: "Pick-up", seat_a: "Seating A", seat_b: "Seating B" }; // level 1's names
  var TYPE = { take_orders: "take orders", clear_tables: "clear tables" };
  var STATUS = { waiting: "Waiting", missed: "No answer, passed on", resolved: "No longer needed" }; // level 1's words

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function hh(h) { return pad(h) + ":00"; }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }

  // ---------- pure ----------
  // A ring of { s, v } per zone, the last SPARK_S simulated seconds.
  function pushSample(buf, s, v) {
    if (buf.length && s < buf[buf.length - 1].s) buf.length = 0; // the clock went back (a reload of the shop)
    buf.push({ s: s, v: v });
    while (buf.length > 1 && buf[0].s < s - SPARK_S) buf.shift();
    return buf;
  }
  // Polyline points for a sparkline w x h; x is time across the 30 minutes ending at the last sample.
  function spark(buf, w, h, top) {
    if (!buf.length) return "";
    var end = buf[buf.length - 1].s, max = Math.max(top || 1, 1);
    buf.forEach(function (p) { max = Math.max(max, p.v); });
    return buf.map(function (p) { return (w - (end - p.s) / SPARK_S * w).toFixed(1) + "," + (h - 1 - p.v / max * (h - 2)).toFixed(1); }).join(" ");
  }
  // This hour's forecast line, from the base rows: "45 orders at 08:00 · band 26 to 74".
  function forecastLine(rows, hour) {
    var r = (rows || []).filter(function (x) { return x.hour === hour; })[0];
    return r ? r.orders + " orders at " + hh(r.hour) + " · band " + r.low + " to " + r.high : null;
  }
  // The latest decision in the event log (dash.log() rows): a job as the rules issued it, or the note
  // to the supervisor when nobody is sent.
  function decision(rows) {
    for (var i = (rows || []).length - 1; i >= 0; i--) {
      var r = rows[i];
      if (r.kind === "alert") return { kind: "job", t: r.alert.t, head: "To " + r.alert.to + " · " + (TYPE[r.alert.type] || r.alert.type) + (r.alert.type === "take_orders" ? "" : " · " + (ZONE_TITLE[r.alert.zone] || r.alert.zone)), why: r.alert.why, rec: r };
      if (r.kind === "notice") return { kind: "none", t: r.t, head: "No job · " + r.what, why: r.why, rec: null };
    }
    return null;
  }
  // What happened to that job, from its record.
  function result(rec) {
    if (!rec) return null;
    var a = rec.alert, ans = rec.status === "on_it" ? "On it" + (rec.response_s != null ? " in " + Math.round(rec.response_s) + " s" : "") : STATUS[rec.status] || rec.status;
    if (rec.status === "waiting") ans = "Waiting for " + a.to;
    return { answer: ans, outcome: rec.outcome || null, waiting: rec.status === "waiting" };
  }

  var api = { HOW: HOW, SHOW_STRIP: SHOW_STRIP, SPARK_S: SPARK_S, pushSample: pushSample, spark: spark, forecastLine: forecastLine, decision: decision, result: result };
  g.LancarZoom2 = api;
  if (typeof document === "undefined") return;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var ZOOM_MS = 700, RENDER_MS = 500, DOT_GAP_MS = 900, LIGHT_MS = 650;

  // ---------- the two new models, in the floor's projection ----------
  function plate(sc, I) {
    sc.shadow(-34, -26, 68, 52, -6);
    sc.box(-34, -26, 68, 52, -6, 6, I.TW.walk, I.TW.baseLit, I.TW.baseDark);
  }
  // Decide: a desk with the rule board standing on it, and a small terminal.
  function desk(svg, fid) {
    var I = g.LancarZoom.iso, sc = I.isoScene(fid), T = I.TW, IP = I.IP;
    plate(sc, I);
    sc.box(-26, -14, 52, 2, 0, 44, "#f3f5f6", "#dde2e5", "#c4cace");          // the board
    [38, 32, 26, 20].forEach(function (z, k) { sc.line(IP(-20, -12, z), IP(k === 1 ? 6 : 14, -12, z), k === 1 ? "#1d4fc4" : "#8b877e", 1.4); });
    sc.box(-24, -4, 48, 20, 0, 13, T.top, T.lit, T.dark);                    // the desk
    sc.box(4, -1, 12, 9, 13, 6, T.machineLit, T.machine, T.machineDark);     // the terminal
    var p = IP(7, 8, 16);
    sc.raw('<circle class="led" cx="' + p[0].toFixed(2) + '" cy="' + p[1].toFixed(2) + '" r="1.3"/>');
    I.isoMount(svg, sc, 2, fid);
  }
  // Act: the door sign on its stand, and a watch lying beside it.
  function signWatch(svg, fid) {
    var I = g.LancarZoom.iso, sc = I.isoScene(fid), T = I.TW, IP = I.IP;
    plate(sc, I);
    sc.box(-26, -14, 20, 6, 0, 3, T.machineLit, T.machine, T.machineDark);   // the foot
    sc.box(-24, -12, 16, 2.5, 3, 40, T.top, T.lit, T.dark);                   // the sign
    [36, 30, 25, 20].forEach(function (z, k) { sc.line(IP(-21, -9.5, z), IP(k ? -13 : -11, -9.5, z), k ? "#8b877e" : T.machine, k ? 1.1 : 2); });
    sc.box(2, 2, 26, 7, 0, 1.6, T.machineLit, T.machine, T.machineDark);      // the strap
    sc.box(9, -1, 12, 13, 1.6, 5, "#4a463f", T.machine, T.machineDark);       // the watch
    var c = IP(15, 5.5, 6.6);
    sc.raw('<circle class="led" cx="' + c[0].toFixed(2) + '" cy="' + c[1].toFixed(2) + '" r="1.6"/>');
    I.isoMount(svg, sc, 2, fid);
  }

  function markup() {
    var st = HOW.steps;
    function station(i, id, obj, card) {
      return '<section class="z2-st" id="z2-' + id + '" data-st="' + id + '"><div class="z2-obj">' + obj + '</div>' +
        '<div class="z2-node"><i></i></div><div class="z2-name"><h2>' + esc(st[i][0]) + '</h2><p>' + esc(st[i][1]) + "</p></div>" +
        '<div class="z2-card">' + card + "</div></section>";
    }
    var counts = ZONES.map(function (id) {
      return '<div class="z2-cnt"><span class="l">' + ZONE_SHORT[id] + '</span><b data-c="' + id + '">–</b><small data-cap="' + id + '"></small><svg class="z2-sp" viewBox="0 0 72 18" preserveAspectRatio="none" aria-hidden="true"><polyline data-sp="' + id + '"/></svg></div>';
    }).join("");
    return '<div class="z2-head"><h2>' + esc(HOW.head) + '</h2><span class="zo-tag">Simulated feed</span></div>' +
      '<div class="z2-row" id="z2-row">' +
      '<svg class="z2-wire" id="z2-wire" aria-hidden="true"><path class="spine" id="z2-p-counts"/><path class="spine" id="z2-p-fc"/><path class="spine" id="z2-p-job"/><path class="spine" id="z2-p-act"/><path class="spine back" id="z2-p-back"/><path class="spine branch" id="z2-p-branch"/><g id="z2-dots"></g></svg>' +
      '<span class="z2-wl" id="z2-l-counts">counts every 2 s</span><span class="z2-wl" id="z2-l-fc">forecast</span><span class="z2-wl" id="z2-l-job">one job</span>' +
      '<span class="z2-wl" id="z2-l-branch">roster · pre-cool</span><span class="z2-wl back" id="z2-l-back">the result is read from the same counts</span>' +
      station(0, "sense", '<div class="z2-sense"><div class="z2-slot" id="z2-slot"></div><svg class="zo-iso z2-mast" id="z2-mast" aria-hidden="true"></svg></div>',
        '<div class="z2-ch"><span data-z="feed">Counts from the edge</span><span>every 2 s</span></div><div class="z2-cnts">' + counts + "</div>") +
      station(1, "forecast", '<svg class="zo-iso z2-hall" id="z2-hall" aria-hidden="true"></svg>',
        '<div class="z2-ch"><span>This hour</span></div><p class="z2-big" data-z="fc">–</p><p class="z2-ln" data-z="roster"></p><p class="z2-ln" data-z="air"></p>') +
      station(2, "compare", '<div class="z2-join" aria-hidden="true"></div>',
        '<div class="z2-ch"><span>Arrivals against forecast</span></div><p class="z2-big" data-z="arr">–</p><p class="z2-ln" data-z="arr-d"></p>' +
        '<div class="z2-ch"><span>Zones against limits</span></div><p class="z2-ln" data-z="queue"></p><p class="z2-ln z2-trend" data-z="qtrend"></p><p class="z2-ln" data-z="tables"></p><p class="z2-ln z2-trend" data-z="ttrend"></p>') +
      station(3, "decide", '<svg class="zo-iso z2-small" id="z2-desk" aria-hidden="true"></svg>',
        '<div class="z2-ch"><span>Latest decision</span><span data-z="dt"></span></div><p class="z2-big" data-z="dhead">–</p><p class="z2-ln" data-z="dwhy"></p>') +
      station(4, "act", '<svg class="zo-iso z2-small" id="z2-sign" aria-hidden="true"></svg>',
        '<div class="z2-ch"><span>What happened</span></div><p class="z2-big" data-z="ans">–</p><p class="z2-ln" data-z="out"></p>' +
        '<div class="z2-ch"><span>Door sign</span></div><p class="z2-ln" data-z="door">–</p><div class="z2-ch"><span>Air-con</span></div><p class="z2-ln" data-z="ac">–</p>') +
      "</div>" +
      (SHOW_STRIP ? '<div class="z2-strip"><div><b>Real</b>' + HOW.real.map(function (x) { return "<span>" + esc(x) + "</span>"; }).join("") + "</div>" +
        "<div><b>Simulated</b>" + HOW.simulated.map(function (x) { return "<span>" + esc(x) + "</span>"; }).join("") + "</div></div>" : "");
  }

  function start(app) {
    var Z = g.LancarZoom, V = Z.view, zo = document.getElementById("zo"), again = document.getElementById("zo-again");
    if (!zo || !again || !V || !Z.iso) { if (again) again.hidden = true; return; }
    var seconds = g.LancarRules.seconds, data = app.data || {};
    var baseRows = Z.rowsFor(data.forecast, "base"), Bbase = Z.board(data, g.LancarWhy, "base");

    // ---------- listening from page start: the sparkline rings, the air-con actions ----------
    var rings = { queue: [], pickup: [], seat_a: [], seat_b: [] }, caps = {};
    var health = { unknown: {} };
    app.bus.subscribe("feed-health", function (h) { if (h) health = h; });
    app.bus.subscribe("zone-state", function (msg) {
      var s = seconds(msg.t);
      msg.zones.forEach(function (z) {
        if (!rings[z.id] || (health.unknown || {})[z.id]) return; // a blocked camera repeats its last count: not a reading
        pushSample(rings[z.id], s, z.people);
        if (z.seats) caps[z.id] = z.seats;
      });
      if (open && dot("up", "counts")) light("sense");
    });
    app.bus.subscribe("energy-action", function () { if (open) light("forecast"); });
    app.bus.subscribe("alert", function () { if (open) { light("compare"); light("decide"); dot("down", "act"); } });
    app.bus.subscribe("ack", function () { if (open) { light("act"); dot("ret", "back"); } });

    // ---------- the view ----------
    var root = document.createElement("div");
    root.className = "z2"; root.id = "zo2"; root.hidden = true;
    root.setAttribute("role", "region"); root.setAttribute("aria-label", "Zoomed out again: the whole loop");
    root.innerHTML = '<header class="zo-top"><div class="nx-brand"><h1>Lancar</h1><p>In a rush, a café has one spare pair of hands. Lancar tells them where to stand.</p></div>' +
      '<div class="zo-nav"><button type="button" class="nx-btn" id="z2-board">Back to the board</button><button type="button" class="nx-btn" id="z2-floor">Back to the floor</button></div></header>' +
      '<main class="z2-stage">' + markup() + "</main>";
    zo.appendChild(root);
    Z.iso.mast($("#z2-mast", root), "z2soft1");
    Z.iso.hall($("#z2-hall", root), "z2soft2");
    desk($("#z2-desk", root), "z2soft3");
    signWatch($("#z2-sign", root), "z2soft4");

    var open = false, timer = 0, slot = $("#z2-slot", root);
    var lvl1 = [zo.querySelector(":scope > .zo-top"), zo.querySelector(":scope > .zo-stage")];
    function fitSlot() { var b = V.modelBox(); slot.style.height = (slot.offsetWidth * b.h / b.w).toFixed(1) + "px"; }
    function setOpen(on, animate) {
      if (on === open) return;
      if (on && (!V.out() || V.touring() || window.innerWidth < V.MIN_WIDTH)) return;
      clearTimeout(timer);
      var anim = animate && !reduce;
      open = on;
      root.classList.toggle("z2-anim", anim);
      lvl1.forEach(function (el) { if (!el) return; if (on) el.setAttribute("inert", ""); else el.removeAttribute("inert"); });
      if (on) {
        root.hidden = false; void root.offsetWidth;
        root.classList.add("on");
        fitSlot(); layoutWire(); render();
        V.retarget(anim);
        $("#z2-board", root).focus({ preventScroll: true });
      } else {
        clearDots();
        root.classList.remove("on");
        V.retarget(anim);
        if (V.out()) again.focus({ preventScroll: true });
        var done = function () { if (!open) root.hidden = true; };
        if (anim) timer = setTimeout(done, ZOOM_MS + 20); else done();
      }
    }
    Z.level2 = { open: function () { return open; }, slot: function () { return slot; }, close: function (animate) { setOpen(false, animate); } };
    again.addEventListener("click", function () { setOpen(true, true); });
    $("#z2-board", root).addEventListener("click", function () { setOpen(false, true); });
    $("#z2-floor", root).addEventListener("click", function () { V.setOut(false, true); });
    window.addEventListener("resize", function () { if (open) { fitSlot(); layoutWire(); } });

    // ---------- the wiring and its dots ----------
    var paths = {}, lens = {}, dotsG = $("#z2-dots", root), moving = [], lastUp = 0;
    function nodeAt(id) {
      var row = $("#z2-row", root).getBoundingClientRect(), n = $("#z2-" + id + " .z2-node i", root).getBoundingClientRect();
      return { x: n.left + n.width / 2 - row.left, y: n.top + n.height / 2 - row.top };
    }
    function setPath(k, d) { paths[k] = $("#z2-p-" + k, root); paths[k].setAttribute("d", d); lens[k] = paths[k].getTotalLength(); }
    function place(id, x, y) { var el = $("#z2-l-" + id, root); el.style.left = Math.round(x) + "px"; el.style.top = Math.round(y) + "px"; }
    function layoutWire() {
      var S = nodeAt("sense"), F = nodeAt("forecast"), C = nodeAt("compare"), D = nodeAt("decide"), A = nodeAt("act");
      var row = $("#z2-row", root).getBoundingClientRect(), r = 12;
      // counts: Sense straight to Compare, past the Forecast station (the forecast is not on the counts' path)
      setPath("counts", "M" + S.x + " " + S.y + " H" + C.x);
      // the forecast sits above the line and joins at Compare
      var rr = Math.min(8, Math.abs(C.y - F.y));
      setPath("fc", "M" + F.x + " " + F.y + " H" + (C.x - rr) + " Q" + C.x + " " + F.y + " " + C.x + " " + (F.y + rr) + " V" + C.y);
      setPath("job", "M" + C.x + " " + C.y + " H" + D.x);
      setPath("act", "M" + D.x + " " + D.y + " H" + A.x);
      // the return leg, under the cards: the result is read from the same counts
      var cards = root.querySelectorAll(".z2-card"), bottom = 0;
      cards.forEach(function (c) { bottom = Math.max(bottom, c.getBoundingClientRect().bottom - row.top); });
      var yb = bottom + 16, sx = S.x - 0;
      setPath("back", "M" + A.x + " " + bottom + " V" + (yb - r) + " Q" + A.x + " " + yb + " " + (A.x - r) + " " + yb + " H" + (sx + r) + " Q" + sx + " " + yb + " " + sx + " " + (yb - r) + " V" + bottom);
      // a short branch from Forecast to what it feeds besides the comparison
      setPath("branch", "M" + F.x + " " + F.y + " H" + (F.x - 34));
      place("counts", (S.x + F.x) / 2 - 20, S.y + 7);
      place("fc", (F.x + C.x) / 2 - 20, F.y - 17);
      place("job", (D.x + A.x) / 2 - 22, D.y - 17);
      place("branch", F.x - 40, F.y - 6);
      place("back", (S.x + A.x) / 2 - 120, yb + 5);
    }
    function light(id) {
      var el = $("#z2-" + id, root);
      el.classList.remove("lit"); void el.offsetWidth; el.classList.add("lit");
      clearTimeout(el._t); el._t = setTimeout(function () { el.classList.remove("lit"); }, LIGHT_MS);
    }
    function feedOk() { return app.dash.feed() !== "lost" && !Object.keys(health.unknown || {}).length; }
    function dot(kind, k) {
      if (!open || !paths[k] || (reduce && kind !== "up")) return false;
      if (kind === "up") { if (!feedOk()) return; var now = performance.now(); if (now - lastUp < DOT_GAP_MS) return; lastUp = now; }
      if (reduce) return true;
      var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("r", kind === "down" ? 4 : 3.2); c.setAttribute("class", kind === "ret" ? "up" : kind); c.setAttribute("visibility", "hidden");
      dotsG.appendChild(c);
      moving.push({ el: c, k: k, t0: performance.now(), ms: kind === "down" ? 1200 : kind === "ret" ? 1600 : 900 });
      return true;
    }
    function clearDots() { moving.forEach(function (d) { d.el.remove(); }); moving = []; }
    function frame(now) {
      for (var i = moving.length - 1; i >= 0; i--) {
        var d = moving[i], p = (now - d.t0) / d.ms;
        if (p < 0) continue;
        p = Math.min(1, p);
        var pt = paths[d.k].getPointAtLength(lens[d.k] * p);
        d.el.setAttribute("cx", pt.x); d.el.setAttribute("cy", pt.y); d.el.removeAttribute("visibility");
        if (p >= 1) { d.el.remove(); moving.splice(i, 1); }
      }
      window.requestAnimationFrame(frame);
    }
    window.requestAnimationFrame(frame);

    // ---------- the cards ----------
    function set(name, text) { var el = root.querySelector('[data-z="' + name + '"]'); if (el && el.textContent !== text) el.textContent = text; return el; }
    var lastRows = 0, lastRes = "";
    function render() {
      var msg = app.dash.latest(), feed = app.dash.feed(), z = {};
      if (msg) msg.zones.forEach(function (x) { z[x.id] = x; });
      var blocked = Object.keys(health.unknown || {}), lost = feed === "lost";
      // Sense
      var fEl = set("feed", lost ? "Feed lost · alerts held" : blocked.length ? ZONE_TITLE[blocked[0]] + " camera blocked" : "Counts from the edge");
      fEl.className = lost || blocked.length ? "bad" : "";
      ZONES.forEach(function (id) {
        var unknown = lost || !!(health.unknown || {})[id], el = root.querySelector('[data-c="' + id + '"]');
        var v = z[id] && !unknown ? String(z[id].people) : "?";
        if (el.textContent !== v) el.textContent = v;
        var cap = root.querySelector('[data-cap="' + id + '"]'), ct = z[id] && z[id].seats ? "/" + z[id].seats : "";
        if (cap.textContent !== ct) cap.textContent = ct;
        root.querySelector('[data-sp="' + id + '"]').setAttribute("points", spark(rings[id], 72, 18, caps[id]));
      });
      // Forecast
      var nowS = app.now(), hour = Math.floor(nowS / 3600);
      set("fc", forecastLine(baseRows, hour) || "No forecast for " + hh(hour));
      var M = Z.more(data, null, "base", null), ro = M.roster.filter(function (r) { return r.hour === hour; })[0];
      set("roster", ro ? "Roster " + hh(hour) + ": " + ro.needed + " crew needed · " + (ro.change || "no change") : "");
      var acts = app.energy && app.energy.actions ? app.energy.actions() : [], lastAc = acts[0] || null;
      var pre = acts.filter(function (x) { return /forecast/.test(x.a.reason); })[0];
      set("air", pre ? String(pre.t).slice(11, 16) + " " + pre.a.reason : "No pre-cool yet");
      // Compare: level 1's own strings
      var fig = V.figures(), T = Bbase ? Z.text(Bbase, fig.live, nowS) : null;
      set("arr", T && T.liveVal ? T.liveVal : "–");
      set("arr-d", T && T.totalNow ? T.totalNow : "");
      var room = g.LancarRules.QUEUE_ROOM;
      set("queue", z.queue && !lost && !(health.unknown || {}).queue ? "Queue " + z.queue.people + " of " + room : "Queue ?");
      var qt = document.querySelector('#row-queue [data-ref="trend"]'), tt = document.querySelector('#row-seating [data-ref="trend"]');
      set("qtrend", qt && !lost ? qt.textContent : "");
      var seatsUnknown = lost || (health.unknown || {}).seat_a || (health.unknown || {}).seat_b;
      set("tables", z.seat_a && !seatsUnknown ? "Clean tables " + (z.seat_a.tables_free + z.seat_b.tables_free) : "Clean tables ?");
      set("ttrend", tt && !seatsUnknown ? tt.textContent : "");
      // Decide
      var rows = app.dash.log(), D = decision(rows);
      if (lost) { set("dhead", "No job · Feed lost · alerts held"); set("dwhy", ""); set("dt", ""); }
      else if (!D) { set("dhead", "No job needed"); set("dwhy", ""); set("dt", ""); }
      else { set("dhead", D.head); set("dwhy", D.why); set("dt", String(D.t).slice(11, 16)); }
      root.querySelector('[data-z="dhead"]').classList.toggle("job", !!D && D.kind === "job" && !lost);
      if (rows.length !== lastRows) { if (lastRows && rows[rows.length - 1] && rows[rows.length - 1].kind === "notice") { light("compare"); light("decide"); } lastRows = rows.length; }
      // Act
      var R = D && D.kind === "job" ? result(D.rec) : null;
      set("ans", R ? R.answer : "No job sent");
      root.querySelector('[data-z="ans"]').classList.toggle("wait", !!R && R.waiting);
      set("out", R && R.outcome ? R.outcome : "");
      var key = R ? R.answer + "|" + R.outcome : "";
      if (key !== lastRes) { if (lastRes && R && R.outcome) { light("act"); light("sense"); dot("ret", "back"); } lastRes = key; }
      var head = document.querySelector('#nx-sign [data-s="head"]');
      set("door", head ? head.textContent : "–");
      set("ac", lastAc ? String(lastAc.t).slice(11, 16) + " " + lastAc.a.reason : "No change yet");
    }
    setInterval(function () { if (open) render(); }, RENDER_MS);
  }

  (function wait() {
    if (window.LancarApp && window.LancarRules && g.LancarZoom && g.LancarZoom.view) start(window.LancarApp);
    else if (!window.LancarApp || !g.LancarZoom || !g.LancarZoom.view) window.requestAnimationFrame(wait);
  })();
})(typeof window !== "undefined" ? window : this);
