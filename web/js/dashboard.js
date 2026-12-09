/* LancarDash: the Lancar dashboard. A station board (one ruled row per zone, the crew as name
   tags that move to where Lancar sends them), the age of every reading, the event log, the
   on-screen crew phone and the link to a real phone. Everything here reads zone-state messages
   only; the decision itself lives in rules.js so the headless runs use the same code. */
window.LancarDash = (function () {
  "use strict";

  var LATE_S = 10;            // a reading older than this is shown as late
  var LOST_S = 30;            // older than this the feed counts as lost: Lancar stops deciding on it
  var NOTE_HOLD_S = 20;       // an at-capacity note is shown only if no queue alert follows it within this long
  var ARRIVALS_OVER_S = 10 * 60; // arrivals are compared with the forecast over the last 10 minutes
  var ARRIVALS_MIN_GAP = 4;       // fewer people than this away from the forecast is not called above or below
  var SAME_NOTE_S = 15 * 60;  // an at-capacity note repeated within this long updates its log row instead of adding one
  var AUTO_ANSWER_S = 8;      // the on-screen phone answers by itself after this long, unless a person has it
  var OUTCOME_GIVE_UP_S = 15 * 60;
  var QUEUE_HELD_S = 60;    // a queue alert has worked once the queue has stayed inside the shop this long
  var STEP_S = 2;
  var SOFAR_EVERY_MS = 50, SOFAR_EVERY_S = 4, SOFAR_AT_MOST_S = 30;
  var SENT_HOLD_S = 5 * 60;   // a person Lancar sent stays on that row this long if the job's end is never measured
  var NOTICE_SHOWN_S = 5 * 60; // a note to the supervisor stays under the board this long
  var LOG_SHOWN = 8;          // the newest entries on screen; the rest stay in log()

  var ZONE_TITLE = { queue: "Queue", pickup: "Pickup", seat_a: "Seating A", seat_b: "Seating B" };
  var ZONES = ["queue", "pickup", "seat_a", "seat_b"];
  var SEAT_ZONES = ["seat_a", "seat_b"];
  var STATIONS = [["till", "Till"], ["bar", "Bar"], ["floater", "Floor"]];
  var TYPE_TITLE = { clear_tables: "Clear tables", take_orders: "Take orders along the queue" };
  var STATUS_TEXT = { waiting: "waiting", missed: "no answer in 30 s, passed on", resolved: "no longer needed" };
  var VIA_TEXT = { phone: "on a real phone", auto: "by the page, nobody tapped", screen: "on screen", demo: "by the guided run" };
  var SOFAR_ROWS = [
    ["queue_now", "In the queue right now", 0, "now"],
    ["lost", "Customers lost", 0, "main"],
    ["turned_away", "did not join the queue", 0, "part"],
    ["walkouts", "left with no seat", 0, "part"],
    ["served", "Drinks served", 0],
    ["dirty_table_min", "Table-minutes left dirty", 0],
    ["kwh", "Air-conditioning, kWh", 1]
  ];

  // "Take orders along the queue" already names its zone.
  function titleOf(a) { return (TYPE_TITLE[a.type] || a.type) + (a.type === "take_orders" ? "" : " · " + LancarRules.zoneName(a.zone)); }
  function clock(t) { return t.slice(11, 19); }
  function byId(list) { var o = {}; for (var i = 0; i < list.length; i++) o[list[i].id] = list[i]; return o; }
  function secs(x) { return (x < 10 ? Math.round(x * 10) / 10 : Math.round(x)) + " s"; }
  // Each "·" clause stays on one line, so a narrow cell breaks between clauses and never inside one.
  function clauses(node, text) {
    if (node.getAttribute("data-text") === text) return;
    node.setAttribute("data-text", text);
    node.textContent = "";
    var lead = text.indexOf("· ") === 0;
    (lead ? text.slice(2) : text).split(" · ").forEach(function (part, i) {
      if (i) node.appendChild(document.createTextNode(" · "));
      node.appendChild(el("span", "nw", (lead && !i ? "· " : "") + part));
    });
  }
  function freeText(n) { return n === 0 ? "no clean table free" : n + " clean " + (n === 1 ? "table" : "tables") + " free"; }
  function span(s) {
    s = Math.round(s);
    return s < 60 ? s + " s" : Math.floor(s / 60) + " min" + (s % 60 ? " " + (s % 60) + " s" : "");
  }
  function hhmm(s) { return ("0" + Math.floor(s / 3600)).slice(-2) + ":" + ("0" + Math.floor(s % 3600 / 60)).slice(-2); }
  function minutes(v) { return v === 0 ? "now" : v == null ? "—" : "≈ " + v + " min"; }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function create(opts) {
    var bus = opts.bus, sim = opts.sim, root = opts.root;
    var rulesOpts = { crew: opts.crew, predictive: !!opts.predictive, tillSpareAt: opts.tillSpareAt };
    if (opts.askForecast) rulesOpts.askForecast = opts.askForecast; // the floor manager that asks the forecast (?fm=forecast)
    if (opts.forecastBrake) rulesOpts.forecastBrake = opts.forecastBrake; // the forecast as a brake only (?fm=brake)
    var rules = LancarRules.create(rulesOpts);
    var queueRoom = LancarRules.QUEUE_ROOM || 8;
    root.innerHTML = template();

    var q = function (sel) { return root.querySelector(sel); };
    // The crew phone sits beside the dashboard, in its own column of the page.
    var phoneRoot = opts.phoneRoot || root.appendChild(el("div", "phone-inline"));
    phoneRoot.innerHTML = phoneTemplate();
    var pq = function (sel) { return phoneRoot.querySelector(sel); };
    var refs = {
      live: q("#d-live"), board: q("#d-board"), logBody: q("#d-log-body"), logEmpty: q("#d-log-empty"),
      phone: pq("#d-phone"), link: pq("#d-link"), auto: pq("#d-auto"), sofar: q("#d-sofar-body"), notice: q("#d-notice")
    };

    // ---------- the station board ----------
    var cards = {};
    var boardHtml = "";
    ZONES.forEach(function (id) {
      boardHtml += '<tr id="row-' + id + '">' +
        '<th scope="row" class="b-zone"><span class="b-name">' + ZONE_TITLE[id] + '</span><span class="b-read" data-ref="fresh"></span></th>' +
        '<td class="b-num"><b data-ref="people">0</b></td>' +
        '<td class="b-state"><span class="state state-ok" data-ref="status">ok</span></td>' +
        '<td class="b-facts"><div data-ref="key"></div>' + (id === "queue" ? '<div class="trend" data-ref="trend"></div>' : "") + '</td>' +
        '<td class="b-who" data-ref="who"></td></tr>';
    });
    boardHtml += '<tr id="row-seating" class="b-sum"><th scope="row" class="b-zone"><span class="b-name">All tables</span></th>' +
      '<td class="b-num"><b data-ref="people">0</b></td>' +
      '<td class="b-state"><span class="state state-ok" data-ref="status">ok</span></td>' +
      '<td class="b-facts" colspan="2"><div><b data-ref="free">11</b> <span data-ref="key"></span></div><div class="trend" data-ref="trend"></div></td></tr>';
    boardHtml += '<tr id="row-arrivals" class="b-sum" hidden><th scope="row" class="b-zone"><span class="b-name">Arrivals</span><span class="b-read" data-ref="fresh"></span></th>' +
      '<td class="b-num"><b data-ref="people">0</b></td>' +
      '<td class="b-state"><span class="state state-ok" data-ref="status">as forecast</span></td>' +
      '<td class="b-facts" colspan="2"><div data-ref="key"></div></td></tr>';
    boardHtml += '<tr id="row-stations" class="b-crew"><th scope="row" class="b-zone"><span class="b-name">Crew</span></th>' +
      '<td class="b-facts" colspan="4" data-ref="crew"></td></tr>';
    refs.board.innerHTML = boardHtml;
    ZONES.concat(["seating", "arrivals", "stations"]).forEach(function (id) {
      var r = { box: q("#row-" + id) };
      r.box.querySelectorAll("[data-ref]").forEach(function (n) { r[n.getAttribute("data-ref")] = n; });
      cards[id] = r;
    });

    // ---------- tabs ----------
    function showTab(which) {
      root.querySelectorAll("[data-tab]").forEach(function (x) { x.classList.toggle("active", x.getAttribute("data-tab") === which); });
      root.querySelectorAll("[data-pane]").forEach(function (p) { p.hidden = p.getAttribute("data-pane") !== which; });
    }
    root.querySelectorAll("[data-tab]").forEach(function (b) {
      b.addEventListener("click", function () { showTab(b.getAttribute("data-tab")); });
    });

    var latest = null, clockS = null;
    var rows = [];        // the event log, oldest first: alerts, notices, feed and camera events
    var records = [];     // the alert rows only
    var byAlertId = {};
    var renderQueued = false;
    var push = null;
    var teamPhone = false;   // the team's own phone is linked: a person is always at the controls
    var phoneAway = false;   // a linked phone showed an alert and nobody tapped it
    var feed = "wait";       // wait | fresh | late | lost
    var feedRow = null;
    var unknown = {};        // zone -> the time its sensor stopped reporting
    var cameraRows = {};
    var lastSofarMs = 0, lastSofarS = -1e9;
    var sent = {};           // name -> the answered alert that person is working on
    var lastCrewKey = "";

    // ---------- derived numbers ----------

    function derive(msg) {
      var z = byId(msg.zones);
      return { z: z, standing: z.pickup.waiting_seat, freeTotal: z.seat_a.tables_free + z.seat_b.tables_free };
    }

    function statusOf(id, d) {
      if (id === "queue") return d.z.queue.people > queueRoom ? "spill" : d.z.queue.people >= 6 ? "busy" : "ok";
      if (id === "pickup") return d.z.pickup.drinks_waiting >= 8 ? "spill" : d.z.pickup.drinks_waiting >= 4 ? "busy" : "ok";
      if (id === "seating") return d.freeTotal === 0 && d.standing > 0 ? "spill" : d.freeTotal <= 2 ? "busy" : "ok";
      var zone = d.z[id];
      if (zone.open === false) return "closed";
      if (zone.tables_free === 0 && zone.dirty_tables >= 3) return "spill";
      return zone.tables_free <= 1 ? "busy" : "ok";
    }

    function blind() { return feed === "lost" || SEAT_ZONES.some(function (id) { return !!unknown[id]; }); }

    function publishHealth() {
      var u = {}, k;
      for (k in unknown) if (unknown[k]) u[k] = unknown[k];
      bus.publish("feed-health", { feed: feed, last_t: latest ? latest.t : null, unknown: u, blind: blind() });
    }

    // ---------- rendering (at most once per animation frame) ----------

    function scheduleRender() {
      if (renderQueued) return;
      renderQueued = true;
      requestAnimationFrame(function () { renderQueued = false; render(); });
    }

    function setPill(r, status) {
      r.status.textContent = status === "spill" ? "act now" : status;
      r.status.className = "state state-" + status;
      r.box.setAttribute("data-state", status);
    }

    // The reading column, and the hatched "unknown" row when Lancar cannot see the zone.
    function setFresh(id, age) {
      var r = cards[id], lost = feed === "lost" || !!unknown[id];
      r.box.classList.toggle("row-unknown", lost);
      if (unknown[id]) {
        r.fresh.textContent = "blocked since " + clock(unknown[id]);
        setPill(r, "unknown");
      } else if (feed === "lost") {
        r.fresh.textContent = "last at " + clock(latest.t);
        setPill(r, "unknown");
      } else if (feed === "late") {
        r.fresh.textContent = Math.round(age) + " s old";
      } else {
        r.fresh.textContent = "counted " + clock(latest.t);
      }
      r.fresh.className = "b-read fresh-" + (lost ? "lost" : feed);
    }

    function tag(cls, name, note) {
      return '<span class="tagname ' + cls + '">' + name + (note ? " <i>" + note + "</i>" : "") + "</span>";
    }

    // Where Lancar believes each person is: the roster, plus the alerts they answered.
    function renderCrew() {
      var who = { queue: "", pickup: "", seat_a: "", seat_b: "" }, stations = "", key = "";
      waitingRecords().forEach(function (r) {
        who[r.alert.zone] += tag("tagname-asked", r.alert.to, "asked " + clock(r.alert.t).slice(0, 5));
      });
      Object.keys(sent).forEach(function (name) {
        who[sent[name].alert.zone] += tag("tagname-sent", name, "sent " + clock(sent[name].alert.t).slice(0, 5));
      });
      STATIONS.forEach(function (st) {
        var names = "";
        opts.crew.forEach(function (c) {
          if (c.role !== st[0]) return;
          if (sent[c.name]) { names += tag("tagname-off", c.name, "at " + LancarRules.zoneName(sent[c.name].alert.zone)); return; }
          names += clockS !== null && clockS < c.from_s ? tag("tagname-off", c.name, "from " + hhmm(c.from_s)) : tag("", c.name);
        });
        stations += '<span class="station"><span class="station-name">' + st[1] + "</span>" + (names || '<span class="station-empty">nobody</span>') + "</span>";
      });
      key = JSON.stringify(who) + stations;
      if (key === lastCrewKey) return;
      lastCrewKey = key;
      ZONES.forEach(function (id) { cards[id].who.innerHTML = who[id]; });
      cards.stations.crew.innerHTML = stations;
    }

    function render() {
      if (!latest) return;
      var d = derive(latest), out = rules.outlook ? rules.outlook() : {};
      var age = clockS === null ? 0 : Math.max(0, clockS - LancarRules.seconds(latest.t));
      refs.live.textContent = feed === "lost" ? "feed lost · last counts " + clock(latest.t)
        : feed === "late" ? "late · last counts " + clock(latest.t) + ", " + Math.round(age) + " s old"
        : "live · 4 zones every 2 s · last " + clock(latest.t);
      refs.live.className = "live live-" + feed;

      var over = d.z.queue.people - queueRoom;
      cards.queue.people.textContent = d.z.queue.people;
      clauses(cards.queue.key, over > 0 ? over + " past the door, in the walkway" : queueRoom + " places inside");
      cards.queue.trend.textContent = over > 0 ? "" : out.queue_spill_min == null ? "" : "5-minute trend: at the walkway in " + minutes(out.queue_spill_min);
      setPill(cards.queue, statusOf("queue", d));

      cards.pickup.people.textContent = d.z.pickup.people;
      clauses(cards.pickup.key, d.z.pickup.drinks_waiting + " drinks waiting · " + d.standing + " standing, no seat");
      setPill(cards.pickup, statusOf("pickup", d));

      SEAT_ZONES.forEach(function (id) {
        var zone = d.z[id];
        cards[id].people.textContent = zone.people;
        clauses(cards[id].key, zone.open === false
          ? "closed to save energy · " + zone.dirty_tables + " dirty"
          : freeText(zone.tables_free) + " · " + zone.dirty_tables + " dirty");
        setPill(cards[id], statusOf(id, d));
      });

      cards.seating.people.textContent = d.z.seat_a.people + d.z.seat_b.people;
      cards.seating.free.textContent = freeText(d.freeTotal);
      clauses(cards.seating.key, "· " + (d.z.seat_a.dirty_tables + d.z.seat_b.dirty_tables) + " dirty · " + d.standing + " standing, no seat");
      cards.seating.trend.textContent = d.freeTotal <= 0 ? "" : out.tables_out_min == null ? "" : "5-minute trend: none free in " + minutes(out.tables_out_min);
      setPill(cards.seating, statusOf("seating", d));
      var seatBlind = blind();
      cards.seating.box.classList.toggle("row-unknown", seatBlind);
      if (seatBlind) setPill(cards.seating, "unknown");

      ZONES.forEach(function (id) { setFresh(id, age); });
      renderArrivals();
      renderCrew();
    }

    // People who joined the queue in the last 10 minutes, beside what the forecast expected for this hour.
    var joined = []; // { s, v }: the queue's running count of people in, one sample per message
    function renderArrivals() {
      var r = cards.arrivals, now = LancarRules.seconds(latest.t), hour = Math.floor(now / 3600);
      var plan = null;
      (opts.forecastRows || []).forEach(function (f) { if (f.hour === hour) plan = f; });
      if (!joined.length) return;
      var over = now - joined[0].s;
      r.box.hidden = !plan || over < 120;
      if (r.box.hidden) return;
      var came = joined[joined.length - 1].v - joined[0].v, mins = Math.round(over / 60);
      var expected = plan.orders * over / 3600, ratio = expected > 0 ? came / expected : 1;
      // A handful of people either way is chance, so a quiet hour reads "as forecast".
      if (Math.abs(came - expected) < ARRIVALS_MIN_GAP) ratio = 1;
      var lost = feed === "lost";
      r.people.textContent = came;
      r.fresh.textContent = "last " + mins + " min";
      r.status.textContent = lost ? "unknown" : ratio >= 1.5 ? "above" : ratio <= 0.5 ? "below" : "ok";
      r.status.className = "state state-" + (lost ? "unknown" : ratio >= 1.5 ? "busy" : "ok");
      r.box.classList.toggle("row-unknown", lost);
      clauses(r.key, "forecast for " + hhmm(hour * 3600) + ": " + plan.orders + " orders an hour · about " + Math.round(expected) + " in " + mins + " min · " +
        (ratio >= 1.5 ? (Math.round(ratio * 10) / 10) + " times the forecast" : ratio <= 0.5 ? "under half the forecast" : "in line with it"));
    }


    // ---------- the event log ----------

    function waitingRecords() { return records.filter(function (r) { return r.status === "waiting"; }); }

    function answerText(r) {
      if (r.status !== "on_it") return STATUS_TEXT[r.status];
      var went = !r.dispatched_to ? "nobody was free to go · " : r.dispatched_to !== r.alert.to ? r.dispatched_to + " went instead · " : "";
      var reached = r.seen_s == null ? "" : "reached the phone in " + secs(r.seen_s) + " · ";
      return went + reached + "answered in " + secs(r.response_s) + " · " + (VIA_TEXT[r.via] || r.via) + (r.late ? " · late" : "");
    }

    // The same reason, said to the person it is for.
    function toYou(a) {
      return a.who_why.replace(a.to + " is the floater", "You are the floater").replace("while " + a.to + " is away", "while you are away");
    }

    function alertWhy(a) {
      if (a.ask) return a.ask.why + ".";
      var trend = a.basis === "trend" && a.in_min != null ? " Trend: " + minutes(a.in_min).replace("≈ ", "about ") + " away." : "";
      return a.why + "." + trend;
    }

    function renderLog() {
      refs.logEmpty.hidden = rows.length > 0;
      refs.logBody.innerHTML = "";
      for (var i = rows.length - 1; i >= Math.max(0, rows.length - LOG_SHOWN); i--) {
        var r = rows[i], a = r.alert, li = el("li", "log-item");
        var head = el("div", "log-head");
        head.appendChild(el("time", null, clock(a ? a.t : r.t)));
        if (a) {
          li.className += r.status === "waiting" ? " log-waiting" : "";
          head.appendChild(el("b", null, titleOf(a)));
          head.appendChild(el("span", "log-to", "to " + a.to));
          li.appendChild(head);
          li.appendChild(el("div", "log-why", alertWhy(a) + (a.who_why ? " " + a.who_why : "")));
          var res = el("div", "log-result");
          res.appendChild(el("span", null, answerText(r)));
          if (r.outcome) res.appendChild(el("b", null, r.outcome));
          li.appendChild(res);
        } else {
          li.className += " log-sys";
          head.appendChild(el("b", null, r.what));
          head.appendChild(el("span", "log-to", r.kind === "ask" ? "nobody sent" : "to the supervisor"));
          li.appendChild(head);
          li.appendChild(el("div", "log-why", r.why + (r.times ? " " + r.times + " notes since " + clock(r.since).slice(0, 5) + ", this is the latest." : "")));
          if (r.outcome) { var back = el("div", "log-result"); back.appendChild(el("b", null, r.outcome)); li.appendChild(back); }
        }
        refs.logBody.appendChild(li);
      }
    }

    function addRow(r) { rows.push(r); if (rows.length > 40) rows.shift(); return r; }

    // The measured result of an answered alert, read from the same zone counts.
    function trackOutcomes(d, now) {
      var changed = false;
      records.forEach(function (r) {
        if (r.status !== "on_it" || r.outcome_done || unknown[r.alert.zone]) return;
        var zone = d.z[r.alert.zone], took = now - r.ack_s, a = r.alert;
        if (a.type === "take_orders") {
          // One reading at 8 is not a result: the queue has to stay inside the shop for a minute.
          if (zone.people > queueRoom) r.inside_s = null;
          else if (r.inside_s == null) r.inside_s = now;
          if (r.inside_s != null && now - r.inside_s >= QUEUE_HELD_S) {
            r.outcome = "queue " + r.before.people + " → " + zone.people + ", inside the shop again after " + span(Math.max(r.inside_s - r.ack_s, STEP_S));
          } else if (took > OUTCOME_GIVE_UP_S) r.outcome = "queue still " + zone.people + " after " + span(took);
        } else if (zone.dirty_tables === 0) {
          r.outcome = r.before.dirty + " dirty → 0 in " + span(took) +
            (r.before.standing > 0 ? ", " + r.before.standing + " standing → " + d.standing : "");
        } else if (took > OUTCOME_GIVE_UP_S) {
          r.outcome = "still " + zone.dirty_tables + " dirty after " + span(took);
        }
        if (r.outcome) r.outcome_done = true;
        if (r.outcome || took > SENT_HOLD_S) {
          if (r.dispatched_to && sent[r.dispatched_to] === r) delete sent[r.dispatched_to];
        }
        if (r.outcome) changed = true;
      });
      return changed;
    }

    // ---------- the on-screen phone ----------

    function renderPhone() {
      var waiting = waitingRecords();
      refs.phone.innerHTML = "";
      if (!waiting.length) {
        var last = records[records.length - 1];
        if (last && last.status === "on_it") {
          var done = el("div", "notif notif-done");
          done.appendChild(el("div", "notif-head", "Lancar · " + clock(last.alert.t)));
          done.appendChild(el("div", "notif-title", titleOf(last.alert)));
          var went = el("div", "notif-body");
          clauses(went, (last.dispatched_to ? last.dispatched_to + " is on the way" : "Nobody was free to go") + " · answered in " + secs(last.response_s));
          done.appendChild(went);
          refs.phone.appendChild(done);
        } else {
          refs.phone.appendChild(el("div", "notif notif-idle", "No alert right now."));
        }
        return;
      }
      waiting.forEach(function (r) {
        var a = r.alert, card = el("div", "notif");
        card.appendChild(el("div", "notif-head", "Lancar · " + clock(a.t) + " · for " + a.to));
        card.appendChild(el("div", "notif-title", titleOf(a)));
        card.appendChild(el("div", "notif-body", alertWhy(a)));
        if (a.who_why) card.appendChild(el("div", "notif-who", "Why you: " + toYou(a)));
        var b = el("button", "btn btn-onit", "On it");
        b.type = "button";
        b.addEventListener("click", function () { answer({ id: a.id, by: a.to, status: "on_it", t: sim.state().t }, "screen"); });
        card.appendChild(b);
        var wait = el("div", "notif-wait", "");
        wait.setAttribute("data-wait", a.id);
        card.appendChild(wait);
        refs.phone.appendChild(card);
      });
    }

    function openCountChanged() {
      bus.publish("alerts-open", waitingRecords().length);
      renderLog();
      renderPhone();
      renderCrew();
    }

    var noticeS = null;
    function showNotice(n) {
      noticeS = LancarRules.seconds(n.t);
      refs.notice.hidden = false;
      refs.notice.textContent = "";
      refs.notice.appendChild(el("b", null, "To the supervisor, " + clock(n.t).slice(0, 5) + ". "));
      refs.notice.appendChild(document.createTextNode(n.why + (n.who_why ? " " + n.who_why : "")));
    }

    var heldNote = null;
    function handle(events, d, now) {
      var changed = false;
      for (var i = 0; i < events.length; i++) {
        var e = events[i];
        if (e.kind === "alert") {
          // "Lancar sends no one" stops being true the moment somebody is sent to the queue.
          if (e.alert.type === "take_orders") { noticeS = null; refs.notice.hidden = true; heldNote = null; }
          var zone = d ? d.z[e.alert.zone] : {};
          var rec = addRow({
            kind: "alert", alert: e.alert, sent_ms: Date.now(), sent_s: now, status: "waiting",
            seen_s: null, response_s: null, via: null, dispatched_to: null, outcome: null,
            before: { dirty: zone.dirty_tables, people: zone.people, standing: d ? d.standing : 0 }
          });
          records.push(rec);
          byAlertId[e.alert.id] = rec;
          bus.publish("alert", e.alert);
          if (push) push.sendAlert(e.alert);
        } else if (e.kind === "notice" && !e.shown) {
          // Held for a few seconds: if the bar catches up and a queue alert goes out, the note was never worth sending.
          heldNote = { notice: e.notice, due_s: now + NOTE_HOLD_S };
        } else if (e.kind === "notice") {
          var what = "At capacity · " + LancarRules.zoneName(e.notice.zone), prev = null;
          for (var k = rows.length - 1; k >= 0 && !prev; k--) {
            if (rows[k].kind === "notice" && rows[k].what === what && now - LancarRules.seconds(rows[k].t) <= SAME_NOTE_S) prev = rows.splice(k, 1)[0];
          }
          if (prev) {
            // The same note again: one row, moved to the top, with the newest numbers and how often it was said.
            prev.times = (prev.times || 1) + 1; prev.since = prev.since || prev.t; prev.t = e.notice.t; prev.why = e.notice.why;
            rows.push(prev);
          } else {
            addRow({ kind: "notice", t: e.notice.t, what: what, why: e.notice.why });
          }
          showNotice(e.notice);
        } else if (e.kind === "ask") {
          // The forecast said wait: a quiet row, one per zone, kept up to date while the waits repeat.
          var askWhat = "Wait · " + LancarRules.zoneName(e.ask.zone), was = null;
          for (var j = rows.length - 1; j >= 0 && !was; j--) {
            if (rows[j].kind === "ask" && rows[j].what === askWhat && now - LancarRules.seconds(rows[j].t) <= SAME_NOTE_S) was = rows.splice(j, 1)[0];
          }
          if (was) { was.times = (was.times || 1) + 1; was.since = was.since || was.t; was.t = e.ask.t; was.why = e.ask.why + "."; was.ask = e.ask; rows.push(was); }
          else addRow({ kind: "ask", t: e.ask.t, what: askWhat, why: e.ask.why + ".", ask: e.ask });
        } else if (byAlertId[e.id] && byAlertId[e.id].status === "waiting") {
          byAlertId[e.id].status = e.kind; // "missed" or "resolved"
          if (e.kind === "missed" && byAlertId[e.id].seen_s != null) phoneAway = true;
        }
        changed = true;
      }
      return changed;
    }

    function onZoneState(msg) {
      latest = msg;
      var d = derive(msg), now = LancarRules.seconds(msg.t);
      var lastIn = joined.length ? joined[joined.length - 1] : null;
      if (lastIn && (now < lastIn.s || d.z.queue.in_total < lastIn.v)) joined = []; // the clock or the counter went back
      joined.push({ s: now, v: d.z.queue.in_total });
      while (joined.length > 1 && joined[1].s <= now - ARRIVALS_OVER_S) joined.shift();
      if (clockS === null || now > clockS) clockS = now;
      var changed = handle(rules.onZoneState(msg, { unknown: unknown }), d, now);
      var measured = trackOutcomes(d, now);
      if (changed) openCountChanged(); else if (measured) renderLog();
      scheduleRender();
    }

    // An acknowledgement, from the on-screen phone, the guided run or a real phone.
    function answer(ack, via) {
      var rec = byAlertId[ack.id];
      if (!rec) return;
      var elapsed = via === "phone" ? (Date.now() - rec.sent_ms) / 1000 : Math.max(0, clockS - rec.sent_s);
      if (ack.status === "seen") {
        if (rec.seen_s == null) { rec.seen_s = (Date.now() - rec.sent_ms) / 1000; renderLog(); }
        return;
      }
      // A tap that comes after the 30 s hand-over still counts, as long as the job is still there.
      var late = rec.status === "missed";
      if (ack.status !== "on_it" || (rec.status !== "waiting" && !late)) return;
      var zone = latest && byId(latest.zones)[rec.alert.zone];
      var stillNeeded = zone && (rec.alert.type === "take_orders" ? zone.people > queueRoom : zone.dirty_tables > 0);
      if (late && !stillNeeded) return;
      if (via === "phone") phoneAway = false;
      rec.status = "on_it";
      rec.response_s = elapsed;
      rec.via = via;
      rec.late = late;
      var now = sim.state().now_s, who = rules.candidates(rec.alert, now);
      rec.ack_s = now;
      for (var c = 0; c < who.length && !rec.dispatched_to; c++) {
        if (sim.dispatch(who[c], rec.alert.type, rec.alert.zone)) rec.dispatched_to = who[c];
      }
      if (rec.dispatched_to) sent[rec.dispatched_to] = rec;
      rules.ack(rec.alert.id, rec.dispatched_to || rec.alert.to, now, rec.alert.zone).forEach(function (id) {
        if (id !== rec.alert.id && byAlertId[id] && byAlertId[id].status === "waiting") byAlertId[id].status = "resolved";
      });
      bus.publish("ack", { id: rec.alert.id, by: ack.by || rec.alert.to, status: "on_it", t: sim.state().t });
      bus.publish("alert-timing", { id: rec.alert.id, seen_s: rec.seen_s, response_s: rec.response_s, via: via === "phone" ? "phone" : "screen" });
      openCountChanged();
    }

    // The on-screen phone answers for a visitor who is only watching. It stays out of the way
    // while a real phone is showing the alert, and comes back if that phone stops answering.
    var autoHeld = false; // the guided run answers its own alerts, so the page's own answer stands down
    function autoApplies(rec) {
      if (autoHeld || !refs.auto.checked || teamPhone) return false;
      return rec.seen_s == null || phoneAway;
    }

    // ---------- the clock: called by the page for every simulated step batch ----------

    function setFeed(next) {
      if (next === feed) return;
      var was = feed;
      feed = next;
      if (next === "lost") {
        feedRow = addRow({
          kind: "feed", t: latest.t, what: "Feed lost",
          why: "No reading from the shop for " + LOST_S + " s. Lancar holds its alerts and shows the last counts, marked unknown."
        });
        renderLog();
      } else if (was === "lost" && feedRow) {
        feedRow.outcome = "back after " + span(LancarRules.seconds(latest.t) - LancarRules.seconds(feedRow.t));
        feedRow = null;
        renderLog();
      }
      publishHealth();
    }

    function tick(nowS) {
      if (clockS === null || nowS > clockS) clockS = nowS;
      if (!latest) return;
      var age = clockS - LancarRules.seconds(latest.t);
      setFeed(age > LOST_S ? "lost" : age > LATE_S ? "late" : "fresh");
      if (feed !== "fresh") {
        scheduleRender();
        if (rules.sweep && handle(rules.sweep(clockS), null, clockS)) openCountChanged();
      }
      waitingRecords().forEach(function (r) {
        var waited = clockS - r.sent_s;
        var node = refs.phone.querySelector('[data-wait="' + r.alert.id + '"]');
        if (node) node.textContent = "waiting " + Math.round(waited) + " s · passes to the next person at " + LancarRules.MISS_AFTER_S + " s";
        if (waited >= AUTO_ANSWER_S && autoApplies(r)) answer({ id: r.alert.id, by: r.alert.to, status: "on_it", t: sim.state().t }, "auto");
      });
      if (noticeS !== null && clockS - noticeS > NOTICE_SHOWN_S) { noticeS = null; refs.notice.hidden = true; }
      if (heldNote && clockS >= heldNote.due_s) {
        var due = heldNote; heldNote = null;
        if (handle([{ kind: "notice", notice: due.notice, shown: true }], null, clockS)) renderLog();
      }
      // Refreshed on the shop's clock, so a stepped recording shows the same table a live run does;
      // the wall-clock check only keeps a fast-forward from redrawing it hundreds of times a second.
      var dueS = clockS - lastSofarS, dueMs = Date.now() - lastSofarMs;
      if (opts.compare && dueS >= SOFAR_EVERY_S && (dueMs > SOFAR_EVERY_MS || dueS >= SOFAR_AT_MOST_S)) {
        lastSofarMs = Date.now(); lastSofarS = clockS; renderSofar();
      }
    }

    // ---------- this shift so far, against the same shift without Lancar ----------

    var lastCompared = null; // the numbers the table is showing now
    function renderSofar() {
      var c = opts.compare(), html = "";
      lastCompared = c;
      SOFAR_ROWS.forEach(function (row) {
        var a = c.live[row[0]], b = c.base[row[0]];
        if (a == null || b == null) return;
        html += "<tr" + (row[3] ? ' class="sofar-' + row[3] + '"' : "") + "><th>" + row[1] + "</th><td>" + a.toFixed(row[2]) + "</td><td>" + b.toFixed(row[2]) + "</td></tr>";
      });
      refs.sofar.innerHTML = html;
    }

    // ---------- a blocked sensor ----------

    bus.subscribe("sensor-health", function (h) {
      if (!h || !ZONE_TITLE[h.zone]) return;
      if (!h.ok && !unknown[h.zone]) {
        unknown[h.zone] = h.t;
        cameraRows[h.zone] = addRow({
          kind: "camera", t: h.t, what: "Sensor blocked · " + ZONE_TITLE[h.zone],
          why: ZONE_TITLE[h.zone] + " keeps its last count, marked unknown. Lancar sends no alert on it and leaves its air-conditioning as it is."
        });
      } else if (h.ok && unknown[h.zone]) {
        if (cameraRows[h.zone]) cameraRows[h.zone].outcome = "reading again after " + span(LancarRules.seconds(h.t) - LancarRules.seconds(unknown[h.zone]));
        unknown[h.zone] = null;
      }
      renderLog();
      publishHealth();
      scheduleRender();
    });

    // ---------- a real phone ----------

    function crewUrl(topic) {
      var u = new URL("crew.html", window.location.href);
      u.search = "?t=" + encodeURIComponent(topic);
      return u.toString();
    }

    function connectPhone(topic, isPrivate) {
      if (push || !window.LancarPush) return;
      topic = topic || LancarPush.randomTopic();
      if (!isPrivate) { try { window.sessionStorage.setItem("lancar-topic", topic); } catch (e) { /* private browsing */ } }
      teamPhone = !!isPrivate;
      push = LancarPush.create({ base: "https://ntfy.sh", topic: topic, crewUrl: crewUrl(topic) });
      push.onAck(function (ack) { answer(ack, "phone"); });
      var statusEl = el("span", "linkstate", "connecting");
      push.onStatus(function (s) { statusEl.textContent = s === "open" ? "listening for the phone" : s === "error" ? "cannot reach the phone service · the on-screen phone still works" : s; statusEl.className = "linkstate linkstate-" + s; });
      refs.link.innerHTML = "";
      if (isPrivate) {
        refs.link.appendChild(el("p", "note", "Alerts also go to the team's own phone as a real push notification."));
      } else {
        var qr = el("div", "qr");
        qr.innerHTML = LancarQr.toSvg(crewUrl(topic), { scale: 3, margin: 3 });
        refs.link.appendChild(qr);
        refs.link.appendChild(el("p", "note", "Scan with a phone camera. That phone becomes the crew phone: the next alert arrives on it and On it comes back here. No app, no sign-in."));
        var open = el("a", "linkopen", "No phone to hand? Open the crew page in a new tab");
        open.href = crewUrl(topic); open.target = "_blank"; open.rel = "noopener";
        refs.link.appendChild(open);
      }
      refs.link.appendChild(statusEl);
      if (!isPrivate) {
        var stop = el("button", "btn linkstop", "Stop using a phone");
        stop.type = "button";
        stop.addEventListener("click", disconnectPhone);
        refs.link.appendChild(stop);
      }
    }

    // Back to the on-screen phone only.
    function disconnectPhone() {
      if (push) push.close();
      push = null; phoneAway = false; teamPhone = false;
      try { window.sessionStorage.removeItem("lancar-topic"); } catch (e) { /* private browsing */ }
      refs.link.innerHTML = "";
      var b = el("button", "btn", "Use a real phone");
      b.type = "button";
      b.addEventListener("click", function () { connectPhone(null, false); });
      refs.link.appendChild(b);
      refs.link.appendChild(el("p", "note", "Scan the QR code with a phone and the alert goes to it over the internet."));
    }

    pq("#d-connect").addEventListener("click", function () { connectPhone(null, false); });
    if (opts.topic) connectPhone(opts.topic, true);
    else {
      // A phone scanned in earlier stays linked when the page reloads (for example at another time of day).
      var saved = null;
      try { saved = window.sessionStorage.getItem("lancar-topic"); } catch (e) { /* private browsing */ }
      if (saved) connectPhone(saved, false);
    }

    bus.subscribe("zone-state", onZoneState);
    renderLog();
    renderPhone();

    return {
      latest: function () { return latest; },
      records: function () { return records.slice(); },
      log: function () { return rows.slice(); },
      slot: function (name) { return q('[data-slot="' + name + '"]'); },
      phoneRoot: function () { return phoneRoot; },
      tick: tick,
      showTab: showTab,
      feed: function () { return feed; },
      hasPhone: function () { return !!push; },
      // which table rule runs: "forecast" (asks the forecast), "brake" or "off" (live counts only)
      floorManager: function () { return rulesOpts.askForecast ? "forecast" : rulesOpts.forecastBrake ? "brake" : "off"; },
      holdAuto: function (on) { autoHeld = !!on; },
      // What the "This shift so far" table shows at this moment, so a caption can quote the same numbers.
      compared: function () { return lastCompared || (opts.compare ? opts.compare() : null); },
      // The guided run taps for the visitor. Returns false when nothing is waiting.
      tapOnIt: function (via) {
        var w = waitingRecords()[0];
        if (!w) return false;
        answer({ id: w.alert.id, by: w.alert.to, status: "on_it", t: sim.state().t }, via || "demo");
        return true;
      }
    };
  }

  function phoneTemplate() {
    return '<div class="col-head"><h2>Crew phone</h2><span class="tag">on screen</span></div>' +
      '<p class="col-sub">Each alert goes to one person and gives the reason.</p>' +
      '<div class="phone" id="d-phone" aria-live="polite"></div>' +
      '<label class="auto"><input type="checkbox" id="d-auto" checked> Answer for me after ' + AUTO_ANSWER_S + ' s</label>' +
      '<div class="link" id="d-link"><button type="button" class="btn" id="d-connect">Use a real phone</button>' +
      '<p class="note">Scan the QR code with a phone and the alert goes to it over the internet.</p></div>';
  }

  function template() {
    return '' +
      '<div class="col-head"><h2>Lancar</h2><span class="live" id="d-live">waiting for the first counts</span></div>' +
      '<div class="tabs" role="tablist">' +
      '<button type="button" class="tab active" data-tab="live">Now</button>' +
      '<button type="button" class="tab" data-tab="proof">Results</button>' +
      '<button type="button" class="tab" data-tab="space">Space</button>' +
      '<button type="button" class="tab" data-tab="energy">Energy</button>' +
      '<button type="button" class="tab" data-tab="plan">Plan ahead</button>' +
      '<button type="button" class="tab" data-tab="net">5G link</button></div>' +
      '<div data-pane="live">' +
      '<table class="board"><thead><tr><th>Zone</th><th>People</th><th>State</th><th>From the counts</th><th>Sent there</th></tr></thead>' +
      '<tbody id="d-board"></tbody></table>' +
      '<p class="notice" id="d-notice" hidden></p>' +
      '<div class="under">' +
      '<section class="did"><h3>What Lancar did</h3>' +
      '<ol class="log" id="d-log-body"></ol>' +
      '<p class="empty" id="d-log-empty">Nothing yet. Lancar sends an alert when a zone is about to cost a customer.</p>' +
      '<p class="note">The shop runs faster than real time, except while an alert is waiting, so answer times are real seconds.</p></section>' +
      '<section class="sofar"><h3>This shift so far <span class="tag tag-sim">SIMULATED</span></h3>' +
      '<table class="sofar-table"><thead><tr><th></th><th>With Lancar</th><th>Without</th></tr></thead><tbody id="d-sofar-body"></tbody></table>' +
      '<p class="note">Without: the same customers and crew, no alerts, every air-conditioning unit on, run alongside in this browser. Both columns are the simulator\u2019s own tally, so they keep moving when the feed to Lancar is cut.</p></section>' +
      '</div>' +
      '</div>' +
      '<div data-pane="proof" hidden><div data-slot="proof"></div></div>' +
      '<div data-pane="space" hidden><div class="pl-head"><h2>How the space is used</h2><span class="tag tag-sim">SIMULATED</span></div><div data-slot="journey"></div><div data-slot="heat"></div></div>' +
      '<div data-pane="energy" hidden><div data-slot="energy"></div></div>' +
      '<div data-pane="plan" hidden><div data-slot="plan"></div></div>' +
      '<div data-pane="net" hidden><div data-slot="net"></div></div>';
  }

  return { create: create };
})();
