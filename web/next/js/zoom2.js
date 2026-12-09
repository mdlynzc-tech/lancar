/* Zoom out again: one job, start to finish. The level 1 chain (shop, 5G cell, edge cloud) and a small
   Lancar board in one picture, with the path a real job takes: a camera films a zone, the video goes
   up over 5G, the edge counts, Lancar checks the count against its limit, sends one job, and the same
   cameras see the result. The six captions follow the latest job in the event log. The forecast's
   hourly figure is drawn apart; when a table job asked the forecast, step 4 shows its answer. The caption logic is pure, so check-zoom.js can test it. */
(function (g) {
  "use strict";

  var HOLD_S = 30;   // the rules' HOLD_S (web/js/rules.js does not expose it; check-zoom.js reads its source and keeps the two equal)
  var ZONE_TITLE = { queue: "Queue", pickup: "Pick-up", seat_a: "Seating A", seat_b: "Seating B" }; // level 1's names
  var ZONE_IN = { queue: "the queue", pickup: "the pick-up", seat_a: "Seating A", seat_b: "Seating B" };
  var TYPE = { take_orders: "take orders", clear_tables: "clear tables" };
  var STATUS = { missed: "No answer, passed on", resolved: "No longer needed" }; // level 1's words
  // the quiet side lane on security: the first two lines describe a real deployment, the third is real here (the event log)
  var SECURITY = ["Security, in a real shop", "SIM sign-in · encrypted · every job logged"];

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function hh(h) { return pad(h) + ":00"; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function rest(s) { var i = String(s).indexOf(". "); return i < 0 ? "" : String(s).slice(i + 2); }

  // ---------- pure ----------
  // The latest decision in the event log (dash.log() rows, oldest first): an alert row or a note to the supervisor.
  function latest(rows) {
    for (var i = (rows || []).length - 1; i >= 0; i--) if (rows[i].kind === "alert" || rows[i].kind === "notice") return rows[i];
    return null;
  }
  // The counts that matter for one zone, from a zone-state message's zones by id.
  function countsFor(zone, z, unknown, room) {
    var u = unknown || {};
    if (!zone) {
      // in words: people in the queue, and the clean tables across both seating zones
      var q = z.queue && !u.queue ? String(z.queue.people) : "?";
      var c = z.seat_a && z.seat_b && !u.seat_a && !u.seat_b ? z.seat_a.tables_free + z.seat_b.tables_free : null;
      return "Queue " + q + " · " + (c === null ? "clean tables ?" : plural(c, "clean table", "clean tables"));
    }
    if (u[zone]) return ZONE_TITLE[zone] + " camera blocked";
    if (!z[zone]) return "?";
    if (zone === "queue") return "Queue " + z.queue.people + " of " + room;
    if (zone === "pickup") return "Pick-up " + plural(z.pickup.drinks_waiting, "drink", "drinks") + " waiting";
    var free = z.seat_a && z.seat_b && !u.seat_a && !u.seat_b ? z.seat_a.tables_free + z.seat_b.tables_free : null;
    return plural(z[zone].dirty_tables, "dirty table", "dirty tables") + (free === null ? "" : " · " + free + " clean left in the shop");
  }
  // The six captions, short labels: { head, value, idle (muted), bad (red) }.
  // s: { row (latest()), feed ("lost" or other), unknown { zone: true }, zones { id: zone }, room (QUEUE_ROOM),
  //   snap: { zones, unknown } the counts as they stood when the shown job or note went out,
  //   fm: the table rule, "forecast", "brake" or "off" (dash.floorManager()); not given: "off" }
  // While a job is shown, step 3 shows the counts it was decided on; step 6 carries what happened after.
  // With the feed lost nothing reads as a job: the steps fall back to the idle words, and Lancar holds its alerts.
  function captions(s) {
    var lost = s.feed === "lost", row = lost ? null : s.row, a = row && row.kind === "alert" ? row.alert : null, note = row && row.kind === "notice" ? row : null;
    var zone = a ? a.zone : note ? "queue" : null, snap = row && s.snap ? s.snap : null;
    var z = snap ? snap.zones || {} : s.zones || {}, unknown = snap ? snap.unknown : s.unknown;
    var out = [];
    out.push({ head: zone ? "Camera films " + ZONE_IN[zone] : "Cameras film the shop", value: "" });
    out.push({ head: "Video over 5G", value: lost ? "Feed lost · alerts held" : "", bad: lost });
    out.push({ head: "Edge AI counts, drops the frames", value: lost ? "?" : countsFor(zone, z, unknown, s.room) });
    // A table job the forecast was asked about shows the question's answer, from the job's own record.
    // With the forecast-asking rule, a table job with no ask is the guardrail: someone is standing with no
    // seat, and that need not have held for 30 s (the hold runs on the dirty tables alone). Otherwise
    // "for 30 s" only when the job fired on the hold; a note does not record how it fired.
    var k = a && a.ask;
    out.push(lost ? { head: "Held", value: "", idle: true } : !row ? { head: "Under the limits", value: "", idle: true }
      : k ? { head: "Asked the forecast", value: (k.expected === 0 ? "hardly any" : "about " + k.expected) + " sit-in in " + k.ahead_min + " min · " + k.clean_tables + " clean" }
      : a && a.type === "clear_tables" && s.fm === "forecast" ? { head: "Someone standing", value: "" }
      : { head: "Over the limit" + (a && a.basis === "threshold" ? " for " + HOLD_S + " s" : ""), value: "" });
    var t = row ? String(row.kind === "alert" ? a.t : note.t).slice(11, 16) : "";
    // a note says why nobody is sent, in one of the rules' two wordings (atCapacityWhy): nobody spare, or the bar full
    out.push(lost ? { head: "Alerts held", value: "", idle: true } : !row ? { head: "No job needed", value: "", idle: true }
      : a ? { head: "Job to " + a.to, value: t + " · " + (TYPE[a.type] || a.type) + " · " + (ZONE_TITLE[a.zone] || a.zone) }
      : { head: /^The bar has/.test(rest(note.why)) ? "No job: bar full" : "No job: nobody free", value: t });
    var six = { head: "", value: "", idle: !a };
    if (a) {
      // the person who went: the first candidate the shop accepted when the job was answered (dashboard answer())
      var who = row.dispatched_to || a.to;
      if (row.status === "on_it" || row.outcome) {
        six.head = who + (a.type === "take_orders" ? " takes orders along the queue" : " clears the tables");
        six.value = row.outcome ? row.outcome : "On it" + (row.response_s != null ? " in " + Math.round(row.response_s) + " s" : "");
      } else if (row.status === "waiting") { six.head = "Sent to " + a.to; six.value = "Waiting"; }
      else if (row.status === "missed") six.head = "No answer from " + a.to;
      else six.head = "Not needed after all";
    }
    out.push(six);
    return out;
  }
  function forecastNow(rows, hour) {
    var r = (rows || []).filter(function (x) { return x.hour === hour; })[0];
    return (r ? r.orders + " orders at " + hh(r.hour) : "No forecast for " + hh(hour)) + " · roster, pre-cool, tables";
  }
  // the energy panel's own list, newest first: [{ t, a: { zone, action, reason } }]
  var AIR_ZONE = { queue: "Queue", pickup: "Pick-up", seat_a: "Seating A", seat_b: "Seating B" };
  var AIR_ACTION = { eco: "eco", on: "on", close: "closed", reopen: "reopened", off: "off", precool: "pre-cooling" };
  function energyLine(acts) {
    var x = (acts || [])[0];
    if (!x) return "No change yet";
    var what = x.a.zone && x.a.action ? (AIR_ZONE[x.a.zone] || x.a.zone) + " " + (AIR_ACTION[x.a.action] || x.a.action) + " · " : "";
    return String(x.t).slice(11, 16) + " · " + what + x.a.reason + " · simulated";
  }

  var api = { HOLD_S: HOLD_S, SECURITY: SECURITY, latest: latest, countsFor: countsFor, captions: captions, forecastNow: forecastNow, energyLine: energyLine };
  g.LancarZoom2 = api;
  if (typeof document === "undefined") return;

  var $ = function (s, r) { return (r || document).querySelector(s); };
  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var ZOOM_MS = 700, RENDER_MS = 500, DOT_GAP_MS = 900, STEP_MS = 400, LIT_MS = 900;
  var W = 1440, H = 900, TAG_GAP = 6;   // the picture is laid out at this size and scaled to the window

  // ---------- the two small models, in the floor's projection ----------
  function plate(sc, I, x, y, w, d) { sc.shadow(x, y, w, d, -6); sc.box(x, y, w, d, -6, 6, I.TW.walk, I.TW.baseLit, I.TW.baseDark); }
  // Lancar: a small version of the level 1 board, an upright panel on a stand
  function board(svg, fid) {
    var I = g.LancarZoom.iso, sc = I.isoScene(fid), T = I.TW, IP = I.IP;
    plate(sc, I, -40, -24, 80, 48);
    sc.box(-34, -6, 68, 18, 0, 5, T.top, T.lit, T.dark);
    sc.box(-32, -12, 64, 2.5, 0, 56, "#fbfaf6", "#e8e3d7", "#cfc7b6");
    var y = -9.5;
    sc.line(IP(-28, y, 50), IP(26, y, 50), "#1d4fc4", 2.2);
    [-28, -14, 0, 14].forEach(function (x) { sc.line(IP(x, y, 43), IP(x + 10, y, 43), "#8b877e", 1.6); });
    var xs = [-28, -20, -12, -4, 4, 12, 20, 26], f = [6, 10, 22, 21, 14, 11, 12, 8];
    var up = xs.map(function (x, i) { return IP(x, y, 8 + f[i] + 5); }), dn = xs.map(function (x, i) { return IP(x, y, 8 + f[i] - 5); }).reverse();
    sc.raw('<polygon points="' + up.concat(dn).map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ") + '" fill="rgba(28,107,58,0.2)"/>');
    for (var i = 0; i < xs.length - 1; i++) sc.line(IP(xs[i], y, 8 + f[i]), IP(xs[i + 1], y, 8 + f[i + 1]), "#1c6b3a", 1.6);
    sc.line(IP(-28, y, 26), IP(26, y, 26), "#bf2a16", 0.9);
    I.isoMount(svg, sc, 2, fid);
  }
  // the door sign on its stand, and a watch lying beside it
  function signWatch(svg, fid) {
    var I = g.LancarZoom.iso, sc = I.isoScene(fid), T = I.TW, IP = I.IP;
    plate(sc, I, -34, -26, 68, 52);
    sc.box(-26, -14, 20, 6, 0, 3, T.machineLit, T.machine, T.machineDark);
    sc.box(-24, -12, 16, 2.5, 3, 40, T.top, T.lit, T.dark);
    [36, 30, 25, 20].forEach(function (z, k) { sc.line(IP(-21, -9.5, z), IP(k ? -13 : -11, -9.5, z), k ? "#8b877e" : T.machine, k ? 1.1 : 2); });
    sc.box(2, 2, 26, 7, 0, 1.6, T.machineLit, T.machine, T.machineDark);
    sc.box(9, -1, 12, 13, 1.6, 5, "#4a463f", T.machine, T.machineDark);
    var c = IP(15, 5.5, 6.6);
    sc.raw('<circle cx="' + c[0].toFixed(2) + '" cy="' + c[1].toFixed(2) + '" r="1.8" fill="#bf2a16"/>');
    I.isoMount(svg, sc, 2, fid);
  }

  // ---------- the picture ----------
  // the path, in picture coordinates: shop -> mast -> hall (video), hall -> Lancar (counts), Lancar -> watch -> shop (the job)
  // the path runs through each model's platform in order: shop -> mast -> hall (video), hall -> board (counts),
  // board -> door sign and watch (the job), then back into the shop along the bottom
  var PATH = {
    video: "M380 440 V282 Q380 272 390 272 H680",
    counts: "M680 272 H1050 Q1060 272 1060 282 V470",
    job: "M1060 470 V690",
    back: "M1060 690 V800 Q1060 810 1050 810 H530 Q520 810 520 800 V705"
  };
  // [x, y, colour, leg]: on a vertical leg ("v") the caption sits right of the badge; on a horizontal leg ("h") below it,
  // from the badge's left edge. The gap from the badge's edge to the caption is the same everywhere.
  var BADGE = [[380, 395, "video", "v"], [504, 272, "video", "h"], [812, 272, "counts", "h"], [1060, 300, "counts", "v"], [1060, 545, "job", "v"], [800, 810, "job", "h"]];
  var R = 14, GAP = 12, BASE = 15;   // badge radius; gap to the caption; title baseline below the caption's top
  function capAt(b) { return b[3] === "v" ? [b[0] + R + GAP, b[1] - BASE] : [b[0] - R, b[1] + R + GAP]; }

  function markup() {
    var badges = BADGE.map(function (b, i) {
      return '<g class="z2-badge ' + b[2] + '" data-step="' + (i + 1) + '"><circle cx="' + b[0] + '" cy="' + b[1] + '" r="14"/><text x="' + b[0] + '" y="' + (b[1] + 5) + '">' + (i + 1) + "</text></g>";
    }).join("");
    var caps = BADGE.map(function (b, i) {
      var at = capAt(b);
      return '<li class="z2-cap ' + b[2] + '" data-step="' + (i + 1) + '" style="left:' + at[0] + "px;top:" + at[1] + 'px"><b data-h></b><span class="v" data-v></span></li>';
    }).join("");
    return '<div class="z2-pic" id="z2-pic">' +
      '<header class="z2-top"><h2>One job, start to finish</h2><div class="zo-nav"><button type="button" class="nx-btn" id="z2-board">Back to the board</button><button type="button" class="nx-btn" id="z2-floor">Back to the floor</button></div></header>' +
      '<svg class="z2-wire" viewBox="0 0 ' + W + " " + H + '" aria-hidden="true">' +
      Object.keys(PATH).map(function (k) { return '<path class="' + k + '" id="z2-p-' + k + '" d="' + PATH[k] + '"/>'; }).join("") + "</svg>" +
      '<div class="z2-slot" id="z2-slot" aria-hidden="true"></div>' +
      '<svg class="zo-iso z2-m" id="z2-mast" style="left:300px;top:96px;height:270px" aria-hidden="true"></svg>' +
      '<svg class="zo-iso z2-m" id="z2-hall" style="left:560px;top:110px;height:190px" aria-hidden="true"></svg>' +
      '<svg class="zo-iso z2-m" id="z2-lancar" style="left:860px;top:84px;height:220px" aria-hidden="true"></svg>' +
      '<svg class="zo-iso z2-m" id="z2-act" style="left:880px;top:575px;height:200px" aria-hidden="true"></svg>' +
      '<svg class="z2-over" viewBox="0 0 ' + W + " " + H + '" aria-hidden="true"><g id="z2-dots"></g>' + badges + "</svg>" +
      '<p class="z2-quiet" data-under="z2-hall">No faces kept</p>' +
      '<p class="z2-quiet" data-under="z2-act">Phones not tracked</p>' +
      '<ol class="z2-caps" aria-live="polite">' + caps + "</ol>" +
      '<div class="z2-sides"><div class="z2-side"><b>Forecast, before and during the shift</b><p data-z="fc"></p></div>' +
      '<div class="z2-side"><b>Energy, from the same counts</b><p class="clip" data-z="air"></p></div>' +
      '<div class="z2-side"><b>' + SECURITY[0] + "</b><p>" + SECURITY[1] + "</p></div></div>" +
      '<div class="z2-legend"><span><i class="video"></i>video</span><span><i class="up"></i>counts</span><span><i class="down"></i>job</span></div>' +
      '<span class="zo-tag z2-tag">Simulated feed</span></div>';
  }

  function start(app) {
    var Z = g.LancarZoom, V = Z.view, zo = document.getElementById("zo"), again = document.getElementById("zo-again");
    if (!zo || !again || !V || !Z.iso) { if (again) again.hidden = true; return; }
    var data = app.data || {}, baseRows = Z.rowsFor(data.forecast, "base");
    var health = { unknown: {} };
    app.bus.subscribe("feed-health", function (h) { if (h) health = h; });

    var root = document.createElement("div");
    root.className = "z2"; root.id = "zo2"; root.hidden = true;
    root.setAttribute("role", "region"); root.setAttribute("aria-label", "Zoomed out again: one job, start to finish");
    root.innerHTML = markup();
    zo.appendChild(root);
    var pic = $("#z2-pic", root), slot = $("#z2-slot", root);
    Z.iso.mast($("#z2-mast", root), "z2s1");
    Z.iso.hall($("#z2-hall", root), "z2s2");
    board($("#z2-lancar", root), "z2s3");
    signWatch($("#z2-act", root), "z2s4");

    // the picture is drawn at 1440 x 900 and scaled to fit the window, centred
    function fit() {
      var s = Math.min(window.innerWidth / W, window.innerHeight / H);
      pic.style.transform = "translate(" + ((window.innerWidth - W * s) / 2).toFixed(1) + "px," + ((window.innerHeight - H * s) / 2).toFixed(1) + "px) scale(" + s.toFixed(4) + ")";
      var b = V.modelBox();
      slot.style.height = (slot.offsetWidth * b.h / b.w).toFixed(1) + "px";
      // the tags sit centred under their model, one gap below its painted box (picture coordinates)
      var pr = pic.getBoundingClientRect();
      root.querySelectorAll("[data-under]").forEach(function (tag) {
        var m = document.getElementById(tag.getAttribute("data-under")).getBoundingClientRect();
        tag.style.left = ((m.left + m.width / 2 - pr.left) / s - tag.offsetWidth / 2).toFixed(1) + "px";
        tag.style.top = ((m.bottom - pr.top) / s + TAG_GAP).toFixed(1) + "px";
      });
    }

    var open = false, timer = 0;
    var lvl1 = [zo.querySelector(":scope > .zo-top"), zo.querySelector(":scope > .zo-stage")];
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
        fit(); lastKey = null; render();
        V.retarget(anim);
        $("#z2-board", root).focus({ preventScroll: true });
      } else {
        clearDots();
        root.classList.remove("on");
        V.retarget(anim);
        if (V.out()) again.focus({ preventScroll: true });
        timer = setTimeout(function () { if (!open) root.hidden = true; }, anim ? ZOOM_MS + 20 : 0);
      }
    }
    // level 1 is closing too: the floor goes straight from here back to the page, with no stop at level 1's slot
    function leave() {
      if (!open) return;
      clearTimeout(timer); clearDots();
      open = false;
      lvl1.forEach(function (el) { if (el) el.removeAttribute("inert"); });
      timer = setTimeout(function () { if (!open) { root.classList.remove("on"); root.hidden = true; } }, reduce ? 0 : ZOOM_MS + 20);
    }
    Z.level2 = { open: function () { return open; }, slot: function () { return slot; }, close: function (animate, toFloor) { if (toFloor) leave(); else setOpen(false, animate); } };
    again.addEventListener("click", function () { setOpen(true, true); });
    $("#z2-board", root).addEventListener("click", function () { setOpen(false, true); });
    $("#z2-floor", root).addEventListener("click", function () { V.setOut(false, true); });
    window.addEventListener("resize", function () { if (open) { fit(); V.retarget(false); } });

    // ---------- dots along the path ----------
    var dotsG = $("#z2-dots", root), moving = [], lastUp = 0, paths = {}, lens = {};
    Object.keys(PATH).forEach(function (k) { paths[k] = $("#z2-p-" + k, root); lens[k] = paths[k].getTotalLength(); });
    function feedOk() { return app.dash.feed() !== "lost"; }
    function dot(cls, k, ms, delay) {
      if (reduce || !open || !feedOk()) return;
      var c = document.createElementNS("http://www.w3.org/2000/svg", "circle");
      c.setAttribute("r", cls === "down" ? 6 : cls === "video" ? 4 : 5); c.setAttribute("class", cls); c.setAttribute("visibility", "hidden");
      dotsG.appendChild(c);
      moving.push({ el: c, k: k, t0: performance.now() + (delay || 0), ms: ms });
    }
    function clearDots() { moving.forEach(function (d) { d.el.remove(); }); moving = []; }
    function frame(now) {
      if (moving.length && !feedOk()) clearDots();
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
    app.bus.subscribe("zone-state", function () {
      if (!open) return;
      var now = performance.now();
      if (now - lastUp < DOT_GAP_MS) return;
      lastUp = now;
      dot("video", "video", 900, 0);
      dot("up", "counts", 900, 900);
    });
    // the counts each job was decided on: the dashboard keeps the message it is handling as latest()
    var snaps = {};
    function snapNow() { var m = app.dash.latest(), z = {}; if (m) m.zones.forEach(function (x) { z[x.id] = x; }); return { zones: z, unknown: Object.assign({}, health.unknown || {}) }; }
    app.bus.subscribe("alert", function (a) { snaps[a.id] = snapNow(); dot("down", "job", 1000, 0); });
    app.bus.subscribe("ack", function () { dot("down", "back", 1200, 0); });

    // ---------- the captions ----------
    var caps = root.querySelectorAll(".z2-cap"), badges = root.querySelectorAll(".z2-badge"), lastKey = null, lastStatus = null, litT = [];
    function lightSteps() {
      litT.forEach(clearTimeout); litT = [];
      for (var i = 0; i < 6; i++) (function (i) {
        litT.push(setTimeout(function () {
          caps[i].classList.add("lit"); badges[i].classList.add("lit");
          litT.push(setTimeout(function () { caps[i].classList.remove("lit"); badges[i].classList.remove("lit"); }, LIT_MS));
        }, reduce ? 0 : i * STEP_MS));
      })(i);
    }
    // "Seating A", "for 30 s", "8 s" never split over two lines
    function keep(t) { return String(t).replace(/\b(Seating|Seat) ([AB])\b/g, "$1\u00a0$2").replace(/\bfor (\d+) s\b/g, "for\u00a0$1\u00a0s").replace(/(\d+) s\b/g, "$1\u00a0s"); }
    function render() {
      var msg = app.dash.latest(), z = {};
      if (msg) msg.zones.forEach(function (x) { z[x.id] = x; });
      var row = latest(app.dash.log());
      var key = row ? (row.alert ? row.alert.id : row.t + row.why) : "";
      if (row && !snaps[key]) snaps[key] = snapNow(); // a note, or a job sent before this view first listened
      var C = captions({ row: row, feed: app.dash.feed(), unknown: health.unknown, zones: z, room: g.LancarRules.QUEUE_ROOM, snap: row ? snaps[key] : null, fm: app.dash.floorManager ? app.dash.floorManager() : "off" });
      C.forEach(function (c, i) {
        var h = caps[i].querySelector("[data-h]"), v = caps[i].querySelector("[data-v]"), val = keep(c.value);
        var hd = keep(c.head);
        if (h.textContent !== hd) h.textContent = hd;
        if (v.textContent !== val) v.textContent = val;
        caps[i].classList.toggle("bad", !!c.bad);
        caps[i].classList.toggle("idle", !!c.idle);
      });
      if (lastKey !== null && key !== lastKey && row) lightSteps();
      // the job ends (withdrawn, or a result read from the counts): a red dot back into the shop
      var st = row && row.alert ? row.status + "|" + (row.outcome || "") : "";
      if (lastKey === key && st !== lastStatus && row && row.alert && (row.status === "resolved" || row.outcome)) dot("down", "back", 1200, 0);
      lastKey = key; lastStatus = st;
      var hour = Math.floor(app.now() / 3600), fc = root.querySelector('[data-z="fc"]'), fl = forecastNow(baseRows, hour);
      if (fc.textContent !== fl) fc.textContent = fl;
      var air = root.querySelector('[data-z="air"]'), al = energyLine(app.energy && app.energy.actions ? app.energy.actions() : []);
      if (air.textContent !== al) air.textContent = al;
    }
    setInterval(function () { if (open) render(); }, RENDER_MS);
  }

  (function wait() {
    if (window.LancarApp && window.LancarRules && g.LancarZoom && g.LancarZoom.view) start(window.LancarApp);
    else window.requestAnimationFrame(wait);
  })();
})(typeof window !== "undefined" ? window : this);
