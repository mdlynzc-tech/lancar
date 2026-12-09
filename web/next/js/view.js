/* The three screens beside the model, and the three numbers under it. Everything here reads the
   engine through window.LancarApp and decides nothing: the alert, the reason, the result and the
   door wording all come from the same code the first page uses. */
(function () {
  "use strict";

  var ZONE = { queue: "the queue", pickup: "pickup", seat_a: "Seating A", seat_b: "Seating B" };
  var ZONE_TITLE = { queue: "Queue", pickup: "Pickup", seat_a: "Seating A", seat_b: "Seating B" };
  var FEED_ROWS = 4;

  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function clock(t) { return t.slice(11, 16); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function secs(x) { return (x < 10 ? Math.round(x * 10) / 10 : Math.round(x)) + " s"; }
  function job(a, byTill) { return a.type === "take_orders" ? "to the queue, second till" : "to " + ZONE[a.zone] + (a.pause_counter || byTill ? ", counter paused" : ", clearing tables"); }
  function jobTitle(a) { return a.type === "take_orders" ? "Open till 2" : "Clear tables"; }
  function jobWhere(a) { return a.type === "take_orders" ? "at the queue, on the handheld" : "in " + ZONE_TITLE[a.zone] + (a.pause_counter ? " · counter pauses" : ""); }

  function start(app) {
    var seconds = window.LancarRules.seconds, missAfter = window.LancarRules.MISS_AFTER_S || 30;
    var health = { unknown: {}, blind: false };
    app.bus.subscribe("feed-health", function (h) { if (h) health = h; });

    // ---------- the numbers under the shop ----------
    var tiles = {};
    document.querySelectorAll("[data-tile]").forEach(function (n) {
      tiles[n.getAttribute("data-tile")] = { a: n.querySelector("[data-with]"), b: n.querySelector("[data-without]"), cost: n.querySelector("[data-cost]") };
    });
    function put(node, text) { if (node && node.textContent !== text) node.textContent = text; }
    // The energy owner's engine eases a unit to eco and back instead of closing Seating B.
    var engineMode = !!(window.LancarEnergy && window.LancarEnergy.ENGINE_MODE);
    // Her reason, shortened for the phone: "empty 10 min", "1 person in", "26.6 °C, above the comfort ceiling".
    function airNote(a) {
      var r = String(a.reason || ""), m;
      if ((m = /empty for only (\d+) minutes/.exec(r))) return "someone was in " + m[1] + " min ago";
      if ((m = /empty for (\d+) minutes/.exec(r))) return "empty " + m[1] + " min";
      if ((m = /^(\d+) occupants? currently/.exec(r))) return m[1] + (m[1] === "1" ? " person in" : " people in");
      if ((m = /temperature is ([\d.]+ °C), above/.exec(r))) return m[1] + ", above the comfort ceiling";
      if ((m = /demand in (\d+) minutes/.exec(r))) return "rush forecast in " + m[1] + " min";
      return r.split(". ")[0];
    }
    var airLatest = null;
    if (engineMode && tiles.kwh && tiles.kwh.b && tiles.kwh.b.parentNode) {
      airLatest = document.createElement("span");
      airLatest.className = "nx-air-latest";
      tiles.kwh.b.parentNode.appendChild(airLatest);
    }
    // The same sums the engine's own comparison makes, read fresh, so a caption that quotes the
    // comparison and these tiles show one number.
    function compare() {
      var c = { live: app.sim.metrics(), base: app.shadow.metrics() }, e = app.energy && app.energy.totals ? app.energy.totals() : null;
      if (e && e.baseline > 0) { c.live.kwh = e.lancar; c.base.kwh = e.baseline; }
      return c;
    }
    function score() {
      var c = compare();
      put(tiles.lost.a, String(c.live.lost)); put(tiles.lost.b, String(c.base.lost));
      put(tiles.wait.a, c.live.wait_min_avg.toFixed(1)); put(tiles.wait.b, c.base.wait_min_avg.toFixed(1));
      // The cost sits in the same tile: with more orders taken, the bar is busier and a drink takes longer.
      var d = c.live.drink_min_avg - c.base.drink_min_avg;
      put(tiles.wait.cost, d >= 0.1 ? "drink " + d.toFixed(1) + " min slower" : d <= -0.1 ? "drink " + (-d).toFixed(1) + " min faster" : "");
      var tone = d <= -0.1 ? "good" : "cost";
      if (tiles.wait.cost && tiles.wait.cost.getAttribute("data-tone") !== tone) tiles.wait.cost.setAttribute("data-tone", tone);
      if (c.live.kwh != null && c.base.kwh != null) { put(tiles.kwh.a, c.live.kwh.toFixed(1)); put(tiles.kwh.b, c.base.kwh.toFixed(1)); }
      if (airLatest) {
        var x = (app.energy && app.energy.actions ? app.energy.actions() : [])[0];
        put(airLatest, x ? " · " + ZONE_TITLE[x.a.zone] + (x.a.action === "eco" ? " eco" : " back on") + " since " + clock(x.t) : "");
      }
    }

    // ---------- how old the counts are ----------
    var feedEl = $("nx-feed");
    function feedLine(now) {
      var msg = app.dash.latest(), feed = app.dash.feed();
      if (!msg) return;
      var age = Math.max(0, Math.round(now - seconds(msg.t)));
      var blocked = Object.keys(health.unknown || {});
      var state = feed === "lost" ? "lost" : blocked.length ? "blocked" : feed;
      var text = feed === "lost" ? "No counts for " + age + " s · alerts held"
        : blocked.length ? ZONE_TITLE[blocked[0]] + " camera blocked · count unknown"
        : "Counts " + Math.max(2, age) + " s old";
      put(feedEl, text);
      if (feedEl.getAttribute("data-feed") !== state) feedEl.setAttribute("data-feed", state);
    }

    // ---------- the sign at the door (customer) ----------
    var sign = $("nx-sign"), s = {};
    sign.querySelectorAll("[data-s]").forEach(function (n) { s[n.getAttribute("data-s")] = n; });
    function door() {
      var msg = app.dash.latest();
      if (!msg) return;
      var blind = !!health.blind, adv = blind ? window.LancarDoor.adviseBlind(msg) : window.LancarDoor.advise(msg);
      if (!adv) return;
      // while the till person is away on a task, the sign says so instead of promising a time to order
      var paused = !blind && app.sim.state().crew.some(function (c) { return c.role === "till" && !!c.where; });
      put(s.head, adv.headline); put(s.line, paused ? "Counter back in a moment · app orders as usual" : adv.lines[0] || "");
      put(s.tables, blind ? "–" : String(adv.tables_free));
      put(s.order, blind ? "–" : adv.order_wait < 1 ? "0" : "~" + adv.order_wait);
      put(s.drink, blind ? "–" : "~" + adv.drink_wait);
      if (sign.getAttribute("data-tone") !== adv.tone) sign.setAttribute("data-tone", adv.tone);
    }

    // ---------- the watch (crew) ----------
    var watch = $("nx-watch"), w = {}, watchSig = "", buzzed = null;
    watch.querySelectorAll("[data-w]").forEach(function (n) { w[n.getAttribute("data-w")] = n; });
    w.onit.addEventListener("click", function () { app.dash.tapOnIt("screen"); });
    watch.addEventListener("animationend", function () { watch.classList.remove("buzz"); });
    var floater = "Ben";
    var till = null;   // when the till person is the one who went, the counter paused, whoever the alert named
    app.sim.state().crew.forEach(function (c) { if (c.role === "floater") floater = c.name; if (c.role === "till") till = c.name; });

    function watchFace(st, now) {
      var recs = app.dash.records(), waiting = null, last = recs[recs.length - 1] || null, i;
      for (i = 0; i < recs.length && !waiting; i++) if (recs[i].status === "waiting") waiting = recs[i];
      var r = waiting || last, who = r ? (!waiting && r.dispatched_to) || r.alert.to : floater;   // once answered, the watch of whoever went
      put(w.time, st.t.slice(11, 16));
      put($("nx-watch-cap"), who + "'s watch");
      var left = waiting ? Math.max(0, Math.ceil(missAfter - (now - waiting.sent_s))) : 0;
      var sig = !r ? "idle " + st.t.slice(11, 16) + who : waiting ? "wait " + r.alert.id + " " + left : r.alert.id + " " + r.status + " " + (r.outcome || "") + " " + (r.dispatched_to || "");
      if (sig === watchSig) return;
      watchSig = sig;
      put(w.who, "Lancar");
      w.body.textContent = "";
      w.onit.hidden = !waiting;
      if (!r) {
        var idle = el("div", "watch-idle");
        idle.appendChild(el("b", null, st.t.slice(11, 16)));
        idle.appendChild(el("span", null, "No alert for " + who));
        w.body.appendChild(idle);
        return;
      }
      var a = r.alert;
      w.body.appendChild(el("div", "watch-title", jobTitle(a)));
      w.body.appendChild(el("div", "watch-where", jobWhere(a)));
      if (waiting) {
        // with the forecast asked, the short form of its answer fits the watch
        w.body.appendChild(el("div", "watch-why", a.ask ? "Forecast: " + (a.ask.expected === 0 ? "hardly any" : "about " + a.ask.expected) + " sit-in in " + a.ask.ahead_min + " min, " + a.ask.clean_tables + " clean." : a.why.split(". ")[0] + "."));
        w.body.appendChild(el("div", "watch-note", "Passes on in " + left + " s"));
        if (buzzed !== a.id) { buzzed = a.id; watch.classList.remove("buzz"); void watch.offsetWidth; watch.classList.add("buzz"); }
        return;
      }
      if (r.status === "on_it") {
        w.body.appendChild(el("div", "watch-why", (r.dispatched_to ? r.dispatched_to + " is on it" : "Nobody was free to go") + " · answered in " + secs(r.response_s)));
        if (r.outcome) w.body.appendChild(el("div", "watch-done", cap(r.outcome)));
      } else {
        w.body.appendChild(el("div", "watch-why", r.status === "missed" ? "No answer in " + missAfter + " s. Passed on." : "No longer needed."));
      }
    }

    // ---------- the phone (owner) ----------
    var list = $("nx-feedlist"), p = {}, feedSig = "", topKey = null;
    document.querySelectorAll("[data-p]").forEach(function (n) { p[n.getAttribute("data-p")] = n; });

    function feedRows() {
      var rows = [];
      app.dash.log().forEach(function (r) {
        if (r.kind === "alert") {
          var a = r.alert, row = { s: r.sent_s, t: clock(a.t), key: a.id };
          if (r.status === "waiting") { row.text = a.to + " " + job(a); row.note = "waiting for an answer"; row.tone = "wait"; }
          else if (r.status === "on_it") {
            row.text = (r.dispatched_to || a.to) + " " + job(a, r.dispatched_to === till);
            row.note = r.outcome ? cap(r.outcome) : r.dispatched_to ? "on it, result to come" : "nobody was free to go";
            row.tone = r.outcome ? "" : r.dispatched_to ? "wait" : "hold";
          } else if (r.status === "missed") { row.text = a.to + " did not answer"; row.note = "passed to the next person"; row.tone = "hold"; }
          else { row.text = a.to + " " + job(a); row.note = "no longer needed"; row.tone = "hold"; }
          rows.push(row);
        } else if (r.kind === "notice") {
          rows.push({ s: seconds(r.t), t: clock(r.t), key: "n" + r.t, text: "Bar at its limit", note: "Lancar sent no one to the queue", tone: "hold" });
        } else if (r.kind === "ask") {
          var k = r.ask;
          rows.push({ s: seconds(r.t), t: clock(r.t), key: "q" + (r.since || r.t) + k.zone, text: ZONE_TITLE[k.zone] + " tables left for now", note: "Forecast: " + (k.expected === 0 ? "hardly any" : "about " + k.expected) + " sit-in in " + k.ahead_min + " min, " + k.clean_tables + " clean", tone: "hold" });
        } else if (r.kind === "feed") {
          rows.push({ s: seconds(r.t), t: clock(r.t), key: "f" + r.t, text: "No counts from the shop", note: r.outcome ? cap(r.outcome) : "alerts held until they return", tone: r.outcome ? "" : "bad" });
        } else if (r.kind === "camera") {
          rows.push({ s: seconds(r.t), t: clock(r.t), key: "c" + r.t, text: r.what.replace("Sensor", "Camera"), note: r.outcome ? cap(r.outcome) : "count marked unknown", tone: r.outcome ? "" : "bad" });
        }
      });
      var airSeen = {};
      (app.energy && app.energy.actions ? app.energy.actions() : []).forEach(function (x) {
        if (engineMode) {
          // The energy owner's engine: one quiet row per zone, its newest change, so flips do not flood the phone.
          if (airSeen[x.a.zone] || (x.a.action !== "eco" && x.a.action !== "on")) return;
          airSeen[x.a.zone] = true;
          rows.push({
            s: seconds(x.t), t: clock(x.t), key: "e" + x.t + x.a.zone + x.a.action, tone: "hold",
            text: ZONE_TITLE[x.a.zone] + " air-con " + (x.a.action === "eco" ? "eased to " : "back to ") + x.a.setpoint_c + " °C",
            note: airNote(x.a)
          });
          return;
        }
        var shut = x.a.action === "close", open = x.a.action === "reopen" || x.a.action === "precool";
        if (!shut && !open) return;
        rows.push({
          s: seconds(x.t), t: clock(x.t), key: "e" + x.t + x.a.zone + x.a.action, tone: "hold",
          text: ZONE_TITLE[x.a.zone] + (shut ? " closed" : " reopened"),
          note: shut ? "empty: lights dimmed, then air-conditioning to 26 °C" : cap(String(x.a.reason || "").split(",")[0])
        });
      });
      rows.sort(function (a, b) { return b.s - a.s; });
      return rows.slice(0, FEED_ROWS);
    }

    function phone(st) {
      put(p.time, st.t.slice(11, 16));
      var msg = app.dash.latest();
      if (msg) {
        var q = 0, free = 0;
        msg.zones.forEach(function (z) { if (z.id === "queue") q = z.people; if (z.tables_free != null) free += z.tables_free; });
        put(p.now, app.dash.feed() === "lost" ? "No counts from the shop" : "Queue " + q + " · " + (health.blind ? "tables unknown" : free + (free === 1 ? " clean table" : " clean tables")));
      }
      var rows = feedRows(), sig = rows.map(function (r) { return r.key + r.text + r.note; }).join("|");
      if (sig === feedSig) return;
      feedSig = sig;
      list.textContent = "";
      if (!rows.length) { list.appendChild(el("li", "phone-empty", "Nothing to report yet.")); return; }
      rows.forEach(function (r, i) {
        var li = el("li", i === 0 && topKey !== null && r.key !== topKey ? "is-new" : null);
        if (r.tone) li.setAttribute("data-tone", r.tone);
        li.appendChild(el("time", null, r.t));
        li.appendChild(el("b", null, r.text));
        if (r.note) li.appendChild(el("span", null, r.note));
        list.appendChild(li);
      });
      topKey = rows[0].key;
    }

    // ---------- the menu, the view switch, a real phone ----------
    var more = $("nx-more"), menu = $("nx-menu");
    function openMenu(on) { menu.hidden = !on; more.setAttribute("aria-expanded", on ? "true" : "false"); }
    more.addEventListener("click", function (e) { e.stopPropagation(); openMenu(menu.hidden); });
    menu.querySelectorAll("[data-open]").forEach(function (b) { b.addEventListener("click", function () { openMenu(false); }); });

    var viewBtn = $("nx-view"), twin = window.LancarTwin.current;
    viewBtn.addEventListener("click", function () {
      var plan = twin.view() !== "plan";
      twin.setView(plan ? "plan" : "iso");
      viewBtn.textContent = plan ? "Model view" : "Plan view";
    });

    // The engine's own "Use a real phone" control, with its QR code, moved under the watch.
    var real = $("nx-realphone"), pop = $("nx-pop"), linkBox = app.dash.phoneRoot().querySelector("#d-link");
    if (linkBox) pop.appendChild(linkBox); else real.hidden = true;
    function openPop(on) { pop.hidden = !on; real.setAttribute("aria-expanded", on ? "true" : "false"); }
    real.addEventListener("click", function (e) { e.stopPropagation(); openPop(pop.hidden); });
    pop.addEventListener("click", function (e) { e.stopPropagation(); });
    menu.addEventListener("click", function (e) { e.stopPropagation(); });
    document.addEventListener("click", function () { openMenu(false); openPop(false); });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape") { openMenu(false); openPop(false); } });

    // ---------- every frame ----------
    var n = 0;
    function frame() {
      var st = app.sim.state(), now = app.now();
      watchFace(st, now);
      score();
      if (n++ % 6 === 0) { feedLine(now); door(); phone(st); put(real, app.dash.hasPhone() ? "A real phone is linked" : "Use a real phone"); }
      window.requestAnimationFrame(frame);
    }
    frame();
  }

  (function wait() { if (window.LancarApp && window.LancarTwin.current) start(window.LancarApp); else window.requestAnimationFrame(wait); })();
})();
