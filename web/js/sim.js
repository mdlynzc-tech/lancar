/* LancarSim: the coffee-shop floor simulation. No DOM use, so it also runs headless. */
window.LancarSim = (function () {
  "use strict";

  var STEP_S = 2;                 // one step = 2 simulated seconds
  var STEPS_PER_MIN = 30;
  var DEFAULT_START_S = 7.5 * 3600; // the clock starts at 07:30, half an hour before the forecast rush
  var FLOATER_LATE_S = 50 * 60;     // the floater's shift starts 50 minutes after the clock does
  var QUEUE_ROOM = 8;             // room for 8 people inside the shop
  var BALK_AT = 14;               // 6 already standing in the walkway: a newcomer walks on instead of joining
  var SEAT_WAIT_LIMIT_S = 8 * 60; // stand and wait up to 8 minutes
  var WALK_S = 20;
  var CLEAR_S = 60;               // 60 s per table
  var DIRTY_CHANCE = 0.9;
  var DINE_IN_SHARE = 0.5;       // share of customers who sit in (exported for the floor manager's forecast question)
  var TABLES = { seat_a: 6, seat_b: 5 }; // 2 seats per table
  var SEATS_PER_TABLE = 2;
  var ZONES = ["queue", "pickup", "seat_a", "seat_b"];
  var SEAT_ZONES = ["seat_a", "seat_b"];
  // Power in kW: [on, eco, off]. kw_baseline is always the "on" power.
  var AC_POWER = { queue: [1.2, 0.7, 0], pickup: [1.2, 0.7, 0], seat_a: [1.6, 0.9, 0], seat_b: [1.6, 0.9, 0] };
  var MODE_INDEX = { on: 0, eco: 1, off: 2 };
  var MODE_SETPOINT = { on: 24, eco: 26, off: null };
  var ROUND_EVERY_S = 10 * 60;    // a floater walks the floor every 10 minutes when the bar can spare them
  var BAR_HANDS_MAX = 3;          // two baristas plus one helper is all the bar has room for
  var BAR_BEHIND = 3;             // this many drinks not yet started: the bar is behind, the floater stays to help
  // Taking orders along the queue with a handheld is line balancing: the order taker is a bar hand,
  // so they go back as soon as the queue is short again or the bar starts to fall behind, after a
  // minimum stay that makes the walk worth it, and never longer than the cap.
  var ORDERS_DONE_AT = 2;
  var ORDERS_MIN_S = 60;
  var ORDERS_BAR_BEHIND = 6;      // drinks not yet started: the bar now needs the hand back more than the queue does (tuned on seeds 1 to 30)
  var ORDERS_MAX_S = 20 * 60;
  var TASKS = { clear_tables: true, take_orders: true };
  // App orders. A share of the forecast's orders is placed on the app before the customer arrives:
  // the drink joins the bar's list at once and the customer walks straight to pick-up. The lead
  // time is set by hand.
  var APP_LEAD_MIN_S = 3 * 60, APP_LEAD_MAX_S = 8 * 60;
  var SCENARIOS = {
    rush:         { rate: 2.5, window_s: 25 * 60 },
    mall_event:   { rate: 1.8, window_s: 90 * 60 },
    tables_dirty: { dirty_now: 4 },
    zone_empty:   { empty_zone: "seat_b", rate: 0.4, window_s: 40 * 60 }
  };

  // Expected customers per hour. The page loads data/forecast.json and passes it in; this copy of
  // the stand-in forecast (Wednesday, normal day) is used when no curve is given, for example in tests.
  function defaultRateCurve() {
    return [
      { hour: 6, orders: 12 }, { hour: 7, orders: 23 }, { hour: 8, orders: 45 }, { hour: 9, orders: 44 },
      { hour: 10, orders: 44 }, { hour: 11, orders: 24 }, { hour: 12, orders: 18 }, { hour: 13, orders: 18 },
      { hour: 14, orders: 19 }, { hour: 15, orders: 17 }, { hour: 16, orders: 18 }, { hour: 17, orders: 20 },
      { hour: 18, orders: 19 }, { hour: 19, orders: 16 }, { hour: 20, orders: 3 }
    ];
  }

  // A hand-made lunch-peak day (not from the forecast), for showing a shop that peaks at midday.
  function lunchRateCurve() {
    return [
      { hour: 7, orders: 18 }, { hour: 8, orders: 30 }, { hour: 9, orders: 26 }, { hour: 10, orders: 26 },
      { hour: 11, orders: 38 }, { hour: 12, orders: 44 }, { hour: 13, orders: 40 }, { hour: 14, orders: 28 },
      { hour: 15, orders: 24 }, { hour: 16, orders: 22 }, { hour: 17, orders: 24 }, { hour: 18, orders: 22 },
      { hour: 19, orders: 16 }, { hour: 20, orders: 8 }
    ];
  }

  // Today's crew. `from_s` is when the person's shift starts or their break ends (seconds since midnight).
  function defaultCrew(startS) {
    return [
      { name: "Aina", role: "till", from_s: 0 },
      { name: "Chong", role: "bar", from_s: 0 },
      { name: "Dina", role: "bar", from_s: 0 },
      { name: "Ben", role: "floater", from_s: (startS == null ? DEFAULT_START_S : startS) + FLOATER_LATE_S }
    ];
  }

  // ---------- helpers ----------

  function rint(rng, lo, hi) { return lo + Math.floor(rng() * (hi - lo + 1)); }

  function normal(rng) {
    var u = Math.max(rng(), 1e-12), v = rng();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
  }

  function poisson(rng, lambda) {
    if (lambda <= 0) return 0;
    if (lambda < 30) {
      var L = Math.exp(-lambda), k = 0, p = 1;
      do { k++; p *= rng(); } while (p > L);
      return k - 1;
    }
    return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal(rng)));
  }

  function round1(x) { return Math.round(x * 10) / 10; }
  function round2(x) { return Math.round(x * 100) / 100; }

  // Seconds since 2026-12-09 00:00 (+08:00) -> ISO string with +08:00.
  function iso(sec) {
    var d = new Date(Date.UTC(2026, 11, 8, 16, 0, 0) + sec * 1000 + 8 * 3600 * 1000);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) +
      "T" + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + "+08:00";
  }

  function rateAt(curve, sec) {
    var hour = Math.floor(sec / 3600);
    for (var i = 0; i < curve.length; i++) if (curve[i].hour === hour) return curve[i].orders;
    return 0;
  }

  // ---------- creation ----------

  function create(opts) {
    opts = opts || {};
    var seed = opts.seed == null ? 7 : opts.seed;
    var bus = opts.bus || null;
    var curve = opts.rateCurve || defaultRateCurve();
    var rounds = opts.rounds !== false; // the floater's routine table round
    // A crew that also opens the second order point by itself on the round, with no Lancar.
    var roundOrders = opts.roundOrders === true;
    // A crew that walks the tables every round even when the bar is behind.
    var roundsAlways = opts.roundsAlways === true;
    // Share of app customers who sit in. Not set: the same as walk-ins.
    var appDineIn = typeof opts.appDineIn === "number" ? opts.appDineIn : null;
    var startS = opts.startS == null ? DEFAULT_START_S : opts.startS;

    // Two streams: one for the arrival list, one for everything that happens on the floor.
    var manifestRng = LancarRng.create(seed);
    var eventRng = LancarRng.create((seed ^ 0x9E3779B9) >>> 0);
    // App orders have their own stream: the share decides who ordered ahead, not who comes or when
    // (while a zone is closed the arrival draws shift a little with the share).
    var onlineShare = opts.onlineShare > 0 ? Math.min(Number(opts.onlineShare), 1) : 0;
    var onlineRng = LancarRng.create((seed ^ 0x51ED270B) >>> 0);
    function viaApp(m) {
      if (onlineShare && onlineRng() < onlineShare) {
        m.app = true; m.order_s = m.arrive_s - rint(onlineRng, APP_LEAD_MIN_S, APP_LEAD_MAX_S);
        if (appDineIn !== null) m.dine_in = onlineRng() < appDineIn;
      }
      return m;
    }

    var now = startS;
    var stepCount = 0;
    var nextId = 1;

    // Arrival manifest: the whole day, known up front, independent of crew actions.
    var manifest = [];
    for (var h = 0; h < curve.length; h++) {
      var n = poisson(manifestRng, curve[h].orders);
      for (var i = 0; i < n; i++) {
        manifest.push(viaApp({
          id: nextId++,
          arrive_s: Math.round(curve[h].hour * 3600 + manifestRng() * 3600),
          dine_in: manifestRng() < DINE_IN_SHARE,
          stay_s: rint(manifestRng, 8 * 60, 20 * 60),
          till_s: rint(manifestRng, 45, 75),
          drink_s: rint(manifestRng, 90, 150),
          collect_s: rint(manifestRng, 5, 25)
        }));
      }
    }
    sortManifest();

    // Customers due before the clock starts never arrive.
    for (var q = 0; q < manifest.length; q++) if (manifest[q].arrive_s < startS) manifest[q].spawned = true;

    var nextIdx = 0;
    var appOrders = [];  // app orders not yet sent to the bar, soonest first
    var queue = [];      // waiting for the till
    var atTill = null;   // { c, done_s }
    var order2 = null;   // { c, done_s }: the handheld order point, open only while someone takes orders
    var pickup = [];     // standing at the pickup counter: waiting for a drink or for a seat
    var bar = { pending: [], slots: [] }; // pending: { c, dur_s }; slots: { c, dur_s, done_s }
    var shelf = [];      // finished drinks waiting to be collected
    var tables = { seat_a: [], seat_b: [] };
    for (var z = 0; z < SEAT_ZONES.length; z++) {
      for (var t = 0; t < TABLES[SEAT_ZONES[z]]; t++) tables[SEAT_ZONES[z]].push({ state: "clean", customer: null, since_s: now });
    }
    var zonesOpen = { seat_a: true, seat_b: true };
    var sensors = {};
    for (var s = 0; s < ZONES.length; s++) sensors[ZONES[s]] = { temp_c: 24, rh: 58, co2_ppm: 420, ac: "on", setpoint_c: 24 };
    var crew = (opts.crew || defaultCrew(startS)).map(function (c) {
      return { name: c.name, role: c.role, break_until_s: c.from_s || null, task: null };
    });
    var activeScenarios = [];
    var nextRoundS = startS + ROUND_EVERY_S;
    var entered = { queue: 0, pickup: 0, seat_a: 0, seat_b: 0 }; // line-crossing counts, as a people counter gives
    var acc = { wait_s: 0, till_count: 0, served: 0, walkouts: 0, turned_away: 0, drink_s: 0, dirty_s: 0, standing_s: 0, kwh: 0, kwh_baseline: 0,
      app_orders: 0, app_served: 0, app_wait_s: 0, app_late: 0 };
    listAppOrders();

    function listAppOrders() {
      appOrders = manifest.filter(function (m) { return m.app && !m.placed && !m.spawned && m.arrive_s >= 0; });
      appOrders.sort(function (a, b) { return a.order_s - b.order_s || a.id - b.id; });
    }

    // An app order reaches the bar. The customer is still on the way.
    function placeApp(c) {
      c.placed = true; c.ordered_s = now; c.drink = "queued";
      bar.pending.push({ c: c, dur_s: c.drink_s });
      acc.app_orders++;
    }

    // Finished app drinks on the shelf whose owner has not walked in yet.
    function readyApp() {
      var n = 0;
      for (var i = 0; i < shelf.length; i++) if (shelf[i].app && shelf[i].arrived_s == null) n++;
      return n;
    }

    function sortManifest() {
      manifest.sort(function (a, b) { return a.arrive_s - b.arrive_s || a.id - b.id; });
    }

    // ---------- customer helpers ----------

    // The head of the queue starts ordering; their wait ends here, at the till or the handheld alike.
    function takeOrder() {
      var head = queue.shift();
      acc.wait_s += now - head.joined_s; acc.till_count++;
      return { c: head, done_s: now + head.till_s };
    }

    function ordered(o) {
      o.stage = "wait_drink"; o.ordered_s = now;
      bar.pending.push({ c: o, dur_s: o.drink_s });
      pickup.push(o); entered.pickup++;
    }

    function removeFromPickup(c) {
      var i = pickup.indexOf(c);
      if (i >= 0) pickup.splice(i, 1);
    }

    function seatedCount(zone) {
      var n = 0, list = tables[zone];
      for (var i = 0; i < list.length; i++) if (list[i].state === "occupied") n++;
      return n;
    }

    function dirtyList(zone) {
      var out = [], list = tables[zone];
      for (var i = 0; i < list.length; i++) if (list[i].state === "dirty") out.push(list[i]);
      return out;
    }

    function freeClean(zone) {
      var list = tables[zone], n = 0;
      for (var i = 0; i < list.length; i++) if (list[i].state === "clean") n++;
      return n;
    }

    function trySeat(c) {
      var bestZone = null, bestFree = 0;
      for (var i = 0; i < SEAT_ZONES.length; i++) {
        var zid = SEAT_ZONES[i];
        if (!zonesOpen[zid]) continue;
        var free = freeClean(zid);
        if (free > bestFree) { bestFree = free; bestZone = zid; }
      }
      if (!bestZone) return false;
      var list = tables[bestZone];
      for (var j = 0; j < list.length; j++) {
        if (list[j].state === "clean") {
          list[j].state = "occupied"; list[j].customer = c; list[j].since_s = now;
          c.stage = "seated"; c.zone = bestZone; c.leave_s = now + c.stay_s; entered[bestZone]++;
          removeFromPickup(c);
          return true;
        }
      }
      return false;
    }

    function leaveTable(c) {
      var list = tables[c.zone];
      for (var i = 0; i < list.length; i++) {
        if (list[i].customer === c) {
          list[i].customer = null;
          list[i].since_s = now;
          list[i].state = eventRng() < DIRTY_CHANCE ? "dirty" : "clean";
        }
      }
      c.stage = "left";
      c.zone = null;
    }

    // ---------- scenarios ----------

    function applyRate(mult, windowS) {
      var from = now, to = now + windowS;
      var rate = rateAt(curve, now);
      if (mult > 1) {
        var extra = poisson(manifestRng, rate * (mult - 1) * windowS / 3600);
        for (var i = 0; i < extra; i++) {
          manifest.push(viaApp({
            id: nextId++,
            arrive_s: Math.round(from + manifestRng() * windowS),
            dine_in: manifestRng() < DINE_IN_SHARE,
            stay_s: rint(manifestRng, 8 * 60, 20 * 60),
            till_s: rint(manifestRng, 45, 75),
            drink_s: rint(manifestRng, 90, 150),
            collect_s: rint(manifestRng, 5, 25)
          }));
        }
      } else {
        for (var j = nextIdx; j < manifest.length; j++) {
          var m = manifest[j];
          if (m.placed) continue; // an app order already at the bar still gets collected
          if (m.arrive_s >= from && m.arrive_s < to && manifestRng() >= mult) m.arrive_s = -1; // removed
        }
      }
      sortManifest();
      // Re-find the first customer who has not arrived yet.
      nextIdx = 0;
      while (nextIdx < manifest.length && (manifest[nextIdx].spawned || manifest[nextIdx].arrive_s < 0)) nextIdx++;
      listAppOrders();
    }

    function scenario(name) {
      if (name === "lunch_rush") name = "rush"; // old name
      var sc = SCENARIOS[name];
      if (!sc) return false;
      if (sc.rate) applyRate(sc.rate, sc.window_s);
      if (sc.dirty_now) {
        var made = 0, list = tables.seat_a;
        for (var i = 0; i < list.length && made < sc.dirty_now; i++) {
          if (list[i].state === "clean") { list[i].state = "dirty"; list[i].since_s = now; made++; }
        }
      }
      if (sc.empty_zone) {
        var zone = sc.empty_zone, zl = tables[zone];
        for (var j = 0; j < zl.length; j++) if (zl[j].customer) leaveTable(zl[j].customer);
      }
      if (sc.rate) {
        activeScenarios = activeScenarios.filter(function (a) { return a.until_s > now; });
        activeScenarios.push({ name: name, until_s: now + sc.window_s, rate: sc.rate });
      }
      return true;
    }

    // ---------- crew ----------

    function crewByName(name) {
      for (var i = 0; i < crew.length; i++) if (crew[i].name === name) return crew[i];
      return null;
    }

    function dispatch(name, task, zoneId) {
      var c = crewByName(name);
      if (!c || c.task || onBreak(c) || !TASKS[task]) return false;
      if (c.role === "bar" && atStation("bar") <= 1) return false; // the last barista never leaves the bar
      if (task === "take_orders") {
        if (orderTaker(false)) return false; // one handheld: a second person would have nothing to take orders on
        zoneId = "queue";
      }
      c.task = { type: task, zone: zoneId, phase: "walk", done_s: now + WALK_S };
      return true;
    }

    // The crew member holding the handheld; with `there`, only once they have reached the queue.
    function orderTaker(there) {
      for (var i = 0; i < crew.length; i++) {
        var t = crew[i].task;
        if (t && t.type === "take_orders" && (!there || t.phase === "orders")) return crew[i];
      }
      return null;
    }

    function onBreak(c) { return c.break_until_s !== null && now < c.break_until_s; }

    // A station only works while its crew member is standing at it.
    function atStation(role) {
      var n = 0;
      for (var i = 0; i < crew.length; i++) if (crew[i].role === role && !crew[i].task && !onBreak(crew[i])) n++;
      return n;
    }

    // Hands making drinks: the baristas at the bar, plus floaters who step in to help (the
    // everyday habit this project is about: in a rush everyone ends up on the bar).
    function barHands() {
      return Math.min(BAR_HANDS_MAX, atStation("bar") + atStation("floater"));
    }

    function stepClearing(task) {
      if (task.phase === "walk") {
        task.phase = "do";
        task.done_s = dirtyList(task.zone).length ? now + CLEAR_S : now;
        return;
      }
      var dirty = dirtyList(task.zone);
      if (dirty.length) {
        dirty[0].state = "clean"; dirty[0].since_s = now;
        task.done_s = dirty.length > 1 ? now + CLEAR_S : now;
      } else {
        task.phase = "return"; task.done_s = now + WALK_S;
      }
    }

    function ordersDone(task) {
      var stayed = now - task.arrived_s;
      if (stayed >= ORDERS_MAX_S) return true;
      return stayed >= ORDERS_MIN_S && (queue.length <= ORDERS_DONE_AT || bar.pending.length >= ORDERS_BAR_BEHIND);
    }

    // A customer already ordering on the handheld is finished before the person walks back.
    function stepOrders(task) {
      if (task.phase === "walk") {
        task.phase = "orders"; task.arrived_s = now; task.done_s = now;
        return;
      }
      if (ordersDone(task) && !order2) { task.phase = "return"; task.done_s = now + WALK_S; }
    }

    function stepCrew() {
      for (var i = 0; i < crew.length; i++) {
        var c = crew[i], task = c.task;
        if (!task || now < task.done_s) continue;
        if (task.phase === "return") c.task = null;
        else if (task.type === "take_orders") stepOrders(task);
        else stepClearing(task);
      }
      // Routine work that happens with or without Lancar:
      var dirtyA = dirtyList("seat_a").length, dirtyB = dirtyList("seat_b").length;
      var target = dirtyA >= dirtyB ? "seat_a" : "seat_b";
      // (a) a floater walks the floor on a fixed round and clears what they find, unless the bar is
      //     behind and has no hand to spare. With roundOrders, a queue out of the door comes first.
      if (rounds && now >= nextRoundS) {
        nextRoundS = now + ROUND_EVERY_S;
        var spare = atStation("bar") + atStation("floater") > BAR_HANDS_MAX;
        if (roundsAlways || spare || bar.pending.length < BAR_BEHIND) {
          var job = roundOrders && queue.length > QUEUE_ROOM ? "take_orders" : dirtyA + dirtyB > 0 ? "clear_tables" : null;
          var where = job === "take_orders" ? "queue" : target;
          for (var f = 0; job && f < crew.length; f++) if (crew[f].role === "floater" && dispatch(crew[f].name, job, where)) break;
        }
      }
      // (b) when the queue is empty and no drinks are waiting, a free crew member clears tables.
      var queueEmpty = queue.length === 0 && !atTill;
      var drinksWaiting = bar.pending.length > 0 || bar.slots.length > 0 || shelf.length > 0;
      if (queueEmpty && !drinksWaiting && dirtyA + dirtyB > 0) {
        var anyoneAway = crew.some(function (c) { return !!c.task; });
        if (!anyoneAway) {
          for (var k = 0; k < crew.length; k++) if (crew[k].role !== "till" && dispatch(crew[k].name, "clear_tables", target)) break;
        }
      }
    }

    // ---------- one step ----------

    function step() {
      now += STEP_S;
      stepCount++;

      // 0. App orders reach the bar ahead of their owner
      while (appOrders.length && appOrders[0].order_s <= now) {
        var ao = appOrders.shift();
        if (!ao.placed && !ao.spawned && ao.arrive_s >= 0) placeApp(ao);
      }

      // 1. Arrivals
      while (nextIdx < manifest.length && (manifest[nextIdx].spawned || manifest[nextIdx].arrive_s <= now)) {
        var c = manifest[nextIdx];
        nextIdx++;
        if (c.spawned) continue; // due before the clock started, or removed by a scenario
        c.spawned = true;
        if (c.app) { // ordered on the app: no queue, straight to pick-up
          if (!c.placed) placeApp(c);
          c.stage = "wait_drink"; c.arrived_s = now; pickup.push(c); entered.pickup++;
          if (c.drink === "ready") c.collect_at_s = now + c.collect_s; else acc.app_late++;
          continue;
        }
        if (queue.length >= BALK_AT) { c.stage = "turned_away"; acc.turned_away++; continue; }
        c.stage = "queue"; c.joined_s = now; entered.queue++;
        queue.push(c);
      }

      // 2. Till, and the handheld order point while someone is taking orders along the queue
      if (atTill && now >= atTill.done_s) { ordered(atTill.c); atTill = null; }
      if (order2 && now >= order2.done_s) { ordered(order2.c); order2 = null; }
      if (!atTill && queue.length && atStation("till") > 0) atTill = takeOrder();
      var taker = orderTaker(true);
      if (!order2 && queue.length && taker && !ordersDone(taker.task)) order2 = takeOrder();

      // 3. Bar: two baristas, one drink each at a time
      for (var b = bar.slots.length - 1; b >= 0; b--) {
        if (now >= bar.slots[b].done_s) {
          var d = bar.slots[b];
          d.c.drink = "ready"; d.c.collect_at_s = d.c.app && d.c.arrived_s == null ? Infinity : now + d.c.collect_s;
          shelf.push(d.c);
          bar.slots.splice(b, 1);
        }
      }
      while (bar.slots.length < barHands() && bar.pending.length) {
        var job = bar.pending.shift();
        job.c.drink = "making";
        bar.slots.push({ c: job.c, dur_s: job.dur_s, done_s: now + job.dur_s });
      }

      // 4. Collect finished drinks
      for (var s = shelf.length - 1; s >= 0; s--) {
        var p = shelf[s];
        if (now < p.collect_at_s) continue;
        shelf.splice(s, 1);
        acc.served++;
        if (p.app) { acc.app_served++; acc.app_wait_s += now - p.arrived_s; } // an app customer's wait starts when they walk in
        else acc.drink_s += now - p.ordered_s;
        if (!p.dine_in) { p.stage = "left"; removeFromPickup(p); }
        else if (!trySeat(p)) { p.stage = "wait_seat"; p.seat_wait_since_s = now; }
      }

      // 5. People waiting for a seat
      for (var w = pickup.length - 1; w >= 0; w--) {
        var q = pickup[w];
        if (q.stage !== "wait_seat") continue;
        if (trySeat(q)) continue;
        if (now - q.seat_wait_since_s >= SEAT_WAIT_LIMIT_S) { q.stage = "left"; removeFromPickup(q); acc.walkouts++; }
      }

      // 6. Seated customers leave
      for (var z = 0; z < SEAT_ZONES.length; z++) {
        var list = tables[SEAT_ZONES[z]];
        for (var t = 0; t < list.length; t++) {
          var cust = list[t].customer;
          if (cust && now >= cust.leave_s) leaveTable(cust);
        }
      }

      // 7. Crew
      stepCrew();

      // 8. Metrics and sensors
      var dirty = dirtyList("seat_a").length + dirtyList("seat_b").length;
      var standing = waitingSeat();
      acc.dirty_s += dirty * STEP_S;
      acc.standing_s += standing * STEP_S;
      updateSensors();
      for (var zi = 0; zi < ZONES.length; zi++) {
        acc.kwh += sensors[ZONES[zi]].kw * STEP_S / 3600;
        acc.kwh_baseline += sensors[ZONES[zi]].kw_baseline * STEP_S / 3600;
      }

      if (bus) bus.publish("zone-state", zoneState());
    }

    function updateSensors() {
      var people = {
        queue: queue.length + (atTill ? 1 : 0),
        pickup: pickup.length,
        seat_a: seatedCount("seat_a"),
        seat_b: seatedCount("seat_b")
      };
      for (var i = 0; i < ZONES.length; i++) {
        var id = ZONES[i], sn = sensors[id], n = Math.min(people[id], 20); // the rise per person saturates
        var running = sn.ac !== "off";
        var target = running ? sn.setpoint_c + 0.12 * n : 29 + 0.12 * n;
        sn.temp_c += (target - sn.temp_c) * (STEP_S / 900);
        var co2Target = 420 + 35 * Math.min(people[id], 30);
        sn.co2_ppm += (co2Target - sn.co2_ppm) * (STEP_S / 200);
        var rhTarget = Math.min(62, Math.max(55, 60 - 0.15 * n));
        sn.rh += (rhTarget - sn.rh) * (STEP_S / 600);
        sn.kw = AC_POWER[id][MODE_INDEX[sn.ac]];
        sn.kw_baseline = AC_POWER[id][0];
      }
    }

    function waitingSeat() {
      var n = 0;
      for (var i = 0; i < pickup.length; i++) if (pickup[i].stage === "wait_seat") n++;
      return n;
    }

    // people: persons seated (every customer comes alone and takes one table).
    // tables_free: clean, empty tables; 0 while the zone is closed.
    function seatZone(id) {
      return {
        id: id, people: seatedCount(id), in_total: entered[id], seats: TABLES[id] * SEATS_PER_TABLE,
        tables_free: zonesOpen[id] ? freeClean(id) : 0, dirty_tables: dirtyList(id).length, open: zonesOpen[id]
      };
    }

    function zoneState() {
      var dwell = 0;
      for (var i = 0; i < queue.length; i++) dwell += now - queue[i].joined_s;
      dwell = queue.length ? Math.round(dwell / queue.length) : 0;
      var zones = [
        // in_total: people who have walked into the zone since opening (a line-crossing count).
        { id: "queue", people: queue.length, in_total: entered.queue, dwell_s: dwell },
        // drinks_waiting: drinks ordered and not yet collected (queued, being made or on the shelf).
        // waiting_seat: people holding a drink and standing because no clean table is free.
        { id: "pickup", people: pickup.length, in_total: entered.pickup, drinks_waiting: bar.pending.length + bar.slots.length + shelf.length, waiting_seat: waitingSeat() },
        seatZone("seat_a"),
        seatZone("seat_b")
      ];
      // From the ordering system, not from a camera: finished app drinks whose owner is still on the way.
      if (onlineShare) zones[1].ready_app = readyApp();
      var sensorsOut = [];
      for (var s = 0; s < ZONES.length; s++) {
        var sn = sensors[ZONES[s]];
        sensorsOut.push({
          zone: ZONES[s], temp_c: round1(sn.temp_c), rh: Math.round(sn.rh), co2_ppm: Math.round(sn.co2_ppm),
          ac: sn.ac, setpoint_c: sn.setpoint_c, kw: sn.kw, kw_baseline: sn.kw_baseline
        });
      }
      return { t: iso(now), outlet: "demo-1", source: "simulated", zones: zones, sensors: sensorsOut };
    }

    function metrics() {
      var m = {
        served: acc.served,
        wait_min_avg: acc.till_count ? round1(acc.wait_s / acc.till_count / 60) : 0,   // queue: join to reaching the till
        drink_min_avg: acc.served - acc.app_served ? round1(acc.drink_s / (acc.served - acc.app_served) / 60) : 0, // counter orders: order placed to drink in hand
        dirty_table_min: round1(acc.dirty_s / 60),
        standing_min: round1(acc.standing_s / 60),
        walkouts: acc.walkouts,
        turned_away: acc.turned_away, // saw the queue out in the walkway and did not join
        lost: acc.turned_away + acc.walkouts,
        kwh: round2(acc.kwh),
        kwh_baseline: round2(acc.kwh_baseline)
      };
      if (onlineShare) {
        m.app_orders = acc.app_orders; m.app_served = acc.app_served;
        m.app_wait_min_avg = acc.app_served ? round1(acc.app_wait_s / acc.app_served / 60) : 0; // walking in to drink in hand
        m.app_late = acc.app_late; // walked in before the drink was ready
      }
      return m;
    }

    function state() {
      var open = {};
      for (var i = 0; i < SEAT_ZONES.length; i++) open[SEAT_ZONES[i]] = zonesOpen[SEAT_ZONES[i]];
      var ac = {};
      for (var j = 0; j < ZONES.length; j++) ac[ZONES[j]] = { mode: sensors[ZONES[j]].ac, setpoint_c: sensors[ZONES[j]].setpoint_c, temp_c: round1(sensors[ZONES[j]].temp_c), kw: sensors[ZONES[j]].kw };
      var tbl = {};
      for (var k = 0; k < SEAT_ZONES.length; k++) {
        tbl[SEAT_ZONES[k]] = tables[SEAT_ZONES[k]].map(function (tb) { var o = { state: tb.state, customer: tb.customer ? tb.customer.id : null }; if (tb.customer && tb.customer.app) o.app = true; return o; });
      }
      var mult = 1;
      for (var a = 0; a < activeScenarios.length; a++) if (activeScenarios[a].until_s > now) mult *= activeScenarios[a].rate;
      return {
        now_s: now, t: iso(now), step: stepCount, seed: seed,
        rate_multiplier: mult,
        scenarios: activeScenarios.filter(function (x) { return x.until_s > now; }).map(function (x) { return { name: x.name, until_s: x.until_s }; }),
        queue: queue.map(function (c) { return { id: c.id, waited_s: now - c.joined_s }; }),
        atTill: atTill ? { id: atTill.c.id, left_s: atTill.done_s - now, total_s: atTill.c.till_s } : null,
        order2: order2 ? { id: order2.c.id, left_s: order2.done_s - now, total_s: order2.c.till_s } : null,
        bar: {
          pending: bar.pending.length,
          making: bar.slots.map(function (sl) { return { id: sl.c.id, left_s: sl.done_s - now, total_s: sl.dur_s }; })
        },
        shelf: shelf.length,
        pickup: pickup.map(function (c) { var o = { id: c.id, seat_wait: c.stage === "wait_seat", waited_s: c.stage === "wait_seat" ? now - c.seat_wait_since_s : 0 }; if (c.app) o.app = true; return o; }),
        tables: tbl,
        zonesOpen: open,
        ac: ac,
        crew: crew.map(function (c) {
          return {
            name: c.name, role: c.role, on_break: onBreak(c), from_s: c.break_until_s || 0, busy: !!c.task,
            where: c.task ? c.task.zone : null, phase: c.task ? c.task.phase : null, task: c.task ? c.task.type : null
          };
        })
      };
    }

    // A crew member who joins part-way through the day (a part-timer the manager approved).
    function addCrew(c) {
      if (crewByName(c.name)) return false;
      crew.push({ name: c.name, role: c.role, break_until_s: c.from_s || null, task: null });
      return true;
    }

    function setZoneOpen(zoneId, open) {
      if (!(zoneId in zonesOpen)) return false;
      zonesOpen[zoneId] = !!open;
      return true;
    }

    function setAc(zoneId, mode, setpoint) {
      if (!sensors[zoneId] || !(mode in MODE_INDEX)) return false;
      var sn = sensors[zoneId];
      sn.ac = mode;
      sn.setpoint_c = setpoint == null ? MODE_SETPOINT[mode] : setpoint;
      sn.kw = AC_POWER[zoneId][MODE_INDEX[mode]];
      return true;
    }

    return {
      step: step,
      state: state,
      zoneState: zoneState,
      scenario: scenario,
      dispatch: dispatch,
      setZoneOpen: setZoneOpen,
      addCrew: addCrew,
      setAc: setAc,
      metrics: metrics
    };
  }

  // Runs with no DOM and no bus. The scenario (if any) is applied 10 simulated minutes in,
  // after the shop has warmed up, so repeated runs compare like with like.
  function runHeadless(opts) {
    opts = opts || {};
    var sim = create({ seed: opts.seed, rateCurve: opts.rateCurve, crew: opts.crew, startS: opts.startS, onlineShare: opts.onlineShare });
    var steps = Math.round((opts.minutes == null ? 60 : opts.minutes) * STEPS_PER_MIN);
    var at = Math.round(10 * STEPS_PER_MIN);
    for (var i = 0; i < steps; i++) {
      if (opts.scenario && i === at) sim.scenario(opts.scenario);
      sim.step();
      if (opts.onStep) opts.onStep(sim, i);
    }
    return sim.metrics();
  }

  // The share of orders placed on the app, for callers that model them. 0.33 is the share of
  // transactions Starbucks reports as mobile orders in its US company-operated stores (Q3 FY26).
  var APP_SHARE = 0.33;
  return { create: create, runHeadless: runHeadless, defaultRateCurve: defaultRateCurve, lunchRateCurve: lunchRateCurve, defaultCrew: defaultCrew, DEFAULT_START_S: DEFAULT_START_S, APP_SHARE: APP_SHARE, DINE_IN_SHARE: DINE_IN_SHARE };
})();
