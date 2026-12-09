/* LancarRules: Lancar's live decision rule. Reads zone-state messages only, decides when a
   seating zone or the queue needs a crew member and who can be spared. No DOM, so the same code
   runs on the dashboard and in the headless before/after runs. */
window.LancarRules = (function () {
  "use strict";

  var DIRTY_MIN = 3;        // dirty tables in one zone before it is worth moving someone
  var FREE_LOW = 1;         // ...and this few clean tables left in the whole shop, or someone already standing
  var HOLD_S = 30;          // the condition must hold this long (ignores a one-frame camera blip)
  var RESOLVE_BELOW = 2;    // an unanswered alert is withdrawn once the zone is back under this
  var MISS_AFTER_S = 30;    // no answer after this long: mark it missed and try the next person
  var AFTER_ACK_S = 5 * 60; // give the crew member time to work before alerting on the same zone again
  var AFTER_MISS_S = 20;
  var DAY0_MS = Date.UTC(2026, 11, 8, 16, 0, 0); // 2026-12-09 00:00 (+08:00)

  var QUEUE_ROOM = 8;       // person 9 onward is spilling into the walkway
  var QUEUE_RESOLVE = 6;    // an unanswered queue alert is withdrawn once the queue is back to this
  // Taking orders along the queue only helps while the bar can make what it takes. drinks_waiting counts
  // the drinks being made too, so 2 or fewer means a hand at the bar is free; any more and extra
  // orders would only move the crowd from the queue to the pickup counter. Tuned on seeds 1 to 30:
  // every looser setting cost more drink wait for the same median of customers lost.
  var BAR_SLACK = 3;
  var NOTICE_EVERY_S = 5 * 60;
  // After the floater answers a queue alert they come back on their own once the queue is short or
  // the bar falls behind (zone-state cannot show which), so the queue may be alerted again sooner
  // than a table zone, to send them out again if it has passed the door once more (tuned on seeds 1 to 30).
  var QUEUE_GAP_S = 3 * 60;
  // Tables or queue for the one spare person: whichever is closer to costing a customer. Someone
  // already standing with a drink and no seat is a walk-out in the making, so tables go first;
  // otherwise the queue goes first, because a queue out of the door turns newcomers away.
  var STANDING_FIRST = 1;

  var TREND_S = 5 * 60;     // trend window, in simulated time, so dropped messages do not shorten it
  var TREND_MIN_N = 10;     // fewer readings than this in the window: no trend
  var MIN_SLOPE = 0.2;      // per minute; anything flatter is noise, as on the dashboard
  var HORIZON_MIN = 30;     // a spill further away than this is not worth reporting
  var EARLY_MIN = 5;        // predictive: alert when the trend says the spill is this close (tuned on seeds 1 to 30)

  // Floor manager that asks the forecast (opts.askForecast, off unless given). Once a zone has been
  // worth clearing for HOLD_S, and nobody is standing without a seat, Lancar asks how many sit-in
  // customers are coming in the next ASK_AHEAD_MIN minutes and clears only if the clean tables are
  // fewer than that plus a margin. A "wait" stands for ASK_WAIT_S unless the zone's dirty or clean
  // table count changes; then it asks again.
  var ASK_AHEAD_MIN = 10;
  var ASK_WAIT_S = 60;
  // The brake (opts.forecastBrake, off unless given): today's trigger is kept, and the forecast may
  // only hold Lancar back. With nobody standing, it asks the same question and waits while fewer
  // than BRAKE_BELOW sit-in customers are expected; otherwise it clears as today. No margin.
  var BRAKE_BELOW = 1;
  var ASK_MARGIN = 0;       // tables kept spare over the forecast (0, 1, 2, 3 tried on mornings 2001 to 2300; 0 waited least in the shop)

  var ZONE_NAME = { seat_a: "Seating A", seat_b: "Seating B", queue: "Queue", pickup: "Pickup" };
  var SEAT_ZONES = ["seat_a", "seat_b"];

  function seconds(t) { return (Date.parse(t) - DAY0_MS) / 1000; }
  function pad4(n) { var s = String(n); while (s.length < 4) s = "0" + s; return s; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function hhmm(sec) {
    var m = Math.floor(sec / 60) % (24 * 60);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return p(Math.floor(m / 60)) + ":" + p(m % 60);
  }
  function round1(x) { return Math.round(x * 10) / 10; }
  function list(names) {
    if (names.length <= 1) return names.join("");
    return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
  }

  // Least-squares slope in units per simulated minute; null when the window is not full yet.
  function slope(samples, now) {
    var n = samples.length;
    if (n < TREND_MIN_N || now - samples[0].s < TREND_S - 10) return null;
    var t0 = samples[0].s, sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (var i = 0; i < n; i++) {
      var x = (samples[i].s - t0) / 60, y = samples[i].v;
      sx += x; sy += y; sxy += x * y; sxx += x * x;
    }
    var denom = n * sxx - sx * sx;
    return denom ? (n * sxy - sx * sy) / denom : 0;
  }

  function create(opts) {
    opts = opts || {};
    var roster = opts.crew || LancarSim.defaultCrew(); // [{ name, role, from_s }]
    var predictive = !!opts.predictive;
    // Arrangement: with a number here, the till person may be sent to clear tables while the queue
    // is this short or shorter (the counter pauses), and goes first when the bar is loaded.
    var tillSpareAt = typeof opts.tillSpareAt === "number" ? opts.tillSpareAt : null;
    // { aheadMin, sitInShare, expected(nowS, aheadMin) -> arrivals, margin }, or null: today's rule.
    var ask = opts.askForecast || null;
    // { aheadMin, sitInShare, expected(nowS, aheadMin) -> arrivals }, or null. Ignored when askForecast is given.
    var brake = !ask && opts.forecastBrake ? opts.forecastBrake : null;
    var askSeq = 0;
    var waitAsk = {};    // zone -> { until_s, key }: the forecast said wait
    var seq = 0, noticeSeq = 0;
    var since = {};      // zone -> when the condition started to hold
    var sinceEarly = {}; // zone -> when the trend started to say the spill is close
    var quietUntil = {}; // zone -> no new alert before this time
    var skip = {};       // zone -> name that did not answer last time
    var busyUntil = {};  // name -> working on an acknowledged alert until this time
    var open = [];       // alerts sent and not yet answered: { alert, sent_s, early }
    var lastNoticeS = null;
    var lastBarista = null; // the barista sent last time
    var qSamples = [], fSamples = []; // { s, v }: queue length, clean tables free
    var lastQ = null, lastFree = null, lastS = null, barSlack = true;

    function remember(samples, now, v) {
      samples.push({ s: now, v: v });
      while (samples.length && samples[0].s < now - TREND_S) samples.shift();
    }

    // { queue_spill_min, tables_out_min, queue_per_min, free_per_min }: minutes until the queue is
    // past the door and until no clean table is left; 0 = already, null = not within 30 minutes.
    function outlook() {
      var qs = lastS === null ? null : slope(qSamples, lastS), fs = lastS === null ? null : slope(fSamples, lastS);
      var out = { queue_spill_min: null, tables_out_min: null, queue_per_min: qs === null ? null : round1(qs), free_per_min: fs === null ? null : round1(fs) };
      var m;
      if (lastQ !== null && lastQ > QUEUE_ROOM) out.queue_spill_min = 0;
      else if (lastQ !== null && qs !== null && qs > MIN_SLOPE) {
        m = Math.ceil((QUEUE_ROOM + 1 - lastQ) / qs);
        if (m <= HORIZON_MIN) out.queue_spill_min = m;
      }
      if (lastFree !== null && lastFree <= 0) out.tables_out_min = 0;
      else if (lastFree !== null && fs !== null && fs < -MIN_SLOPE) {
        m = Math.ceil(lastFree / -fs);
        if (m <= HORIZON_MIN) out.tables_out_min = m;
      }
      return out;
    }

    function free(p, now) {
      return now >= p.from_s && !(busyUntil[p.name] > now) && !open.some(function (o) { return o.alert.to === p.name; }); // one alert per person at a time
    }

    // A barista Lancar sent away is plausibly still away while busy or still asked; the other one
    // then stays, so the bar is never left empty.
    function baristaAway(now, except) {
      return named("bar").some(function (p) {
        return p.name !== except && (busyUntil[p.name] > now || open.some(function (o) { return o.alert.to === p.name; }));
      });
    }

    // Who can be spared right now. A floater goes first: both baristas stay on the bar. For tables,
    // with no floater free, one barista may go: a slower drink is better than a customer walking
    // out. The queue only ever gets the floater, the one spare pair of hands; a barista taking
    // orders would just move the crowd to pickup. The till person is never the one sent to the queue.
    function pick(zone, type, now) {
      var roles = type === "take_orders" ? ["floater"] : ["floater", "bar"], fallback = null;
      if (type === "clear_tables" && tillSpareAt !== null && lastQ !== null && lastQ <= tillSpareAt) roles = barSlack ? ["floater", "till", "bar"] : ["till", "floater", "bar"];
      for (var r = 0; r < roles.length; r++) {
        for (var i = 0; i < roster.length; i++) {
          var p = roster[i];
          if (p.role !== roles[r] || !free(p, now)) continue;
          if (p.role === "bar" && baristaAway(now, p.name)) continue;
          if (skip[zone] === p.name) { fallback = fallback || p; continue; }
          if (p.role === "bar" && tillSpareAt !== null && lastBarista === p.name && named("bar").length > 1) { fallback = fallback || p; continue; } // baristas take turns
          return p;
        }
      }
      return fallback;
    }

    function named(role) { return roster.filter(function (p) { return p.role === role; }); }

    // One plain sentence, from the roster, on why this person and what it costs.
    function whoWhy(who, zone, now) {
      var tills = named("till").map(function (p) { return p.name; });
      if (who.role === "till") {
        // the counter pauses: the queue is short, and nobody leaves the bar
        var hands = named("bar").concat(named("floater")).filter(function (p) { return free(p, now); }).map(function (p) { return p.name; });
        return who.name + " is on the till and " + (lastQ === 0 ? "nobody is" : "only " + lastQ + (lastQ === 1 ? " is" : " are")) + " queueing, so the counter pauses" +
          (hands.length ? " and " + list(hands) + (hands.length === 1 ? " stays" : " stay") + " on the bar." : ".");
      }
      if (who.role === "floater") {
        var bar = named("bar").filter(function (p) { return free(p, now); }).map(function (p) { return p.name; });
        return who.name + " is the floater, so " + (bar.length ? list(bar) + (bar.length === 1 ? " stays" : " stay") + " on the bar." : "nobody else leaves a station.");
      }
      var floaters = named("floater"), why = [];
      for (var i = 0; i < floaters.length; i++) {
        var f = floaters[i];
        if (now < f.from_s) why.push(f.name + "'s shift starts at " + hhmm(f.from_s));
        else if (skip[zone] === f.name) why.push(f.name + " did not answer the last alert");
        else why.push(f.name + " is on another task");
      }
      var head = floaters.length ? list(why) : "There is no floater on today's roster";
      return head + (tills.length ? " and " + list(tills) + " stays on the till" : "") + ", so a barista goes. Drinks slow down while " + who.name + " is away.";
    }

    // Why nobody is sent to the queue: one plain sentence for the at_capacity notice.
    function nobodySpare(now) {
      var floaters = named("floater"), why = [];
      if (!floaters.length) return "There is no floater on today's roster, and the baristas and the till stay where they are.";
      for (var i = 0; i < floaters.length; i++) {
        var f = floaters[i];
        if (now < f.from_s) why.push("nobody is spare until " + f.name + " starts at " + hhmm(f.from_s));
        else why.push(f.name + " is on another task");
      }
      var s = list(why);
      return s.charAt(0).toUpperCase() + s.slice(1) + ", and the baristas and the till stay where they are.";
    }

    // Everyone who could take this alert, the chosen person first. The queue is offered to floaters
    // only; a barista is offered for tables only while no other barista Lancar sent is still away.
    function candidates(alert, now) {
      var out = [alert.to];
      for (var i = 0; i < roster.length; i++) {
        var p = roster[i];
        if (out.indexOf(p.name) >= 0 || now < p.from_s) continue;
        if (p.role === "till" && !(alert.type === "clear_tables" && tillSpareAt !== null && lastQ !== null && lastQ <= tillSpareAt)) continue;
        if (p.role === "bar" && (alert.type === "take_orders" || baristaAway(now, p.name))) continue;
        out.push(p.name);
      }
      return out;
    }

    function expire(now, events) {
      for (var i = open.length - 1; i >= 0; i--) {
        var o = open[i];
        if (now - o.sent_s < MISS_AFTER_S) continue;
        open.splice(i, 1);
        skip[o.alert.zone] = o.alert.to;
        quietUntil[o.alert.zone] = now + AFTER_MISS_S;
        events.push({ kind: "missed", id: o.alert.id });
      }
      return events;
    }

    // An early queue alert is raised before the queue is long, so it stays up while the trend
    // still points at a spill instead of being withdrawn on the next reading.
    function resolved(o, z, out) {
      if (o.alert.type === "take_orders") {
        var stillComing = o.early && out.queue_spill_min !== null && out.queue_spill_min <= EARLY_MIN;
        return z.queue.people <= QUEUE_RESOLVE && !stillComing;
      }
      return z[o.alert.zone].dirty_tables < RESOLVE_BELOW;
    }

    // The condition must hold for HOLD_S; the trend may stand in for it when predictive is on.
    function ready(id, holds, early, now) {
      since[id] = holds ? (since[id] == null ? now : since[id]) : null;
      sinceEarly[id] = early ? (sinceEarly[id] == null ? now : sinceEarly[id]) : null;
      if (holds && now - since[id] >= HOLD_S) return "threshold";
      if (early && now - sinceEarly[id] >= HOLD_S) return "trend";
      return null;
    }

    // Returns a list of events: { kind: "alert", alert } | { kind: "notice", notice } |
    // { kind: "resolved" | "missed", id }. opts.unknown: { zoneId: true } for zones whose reading
    // is not to be trusted right now; nothing is raised for them and their numbers resolve nothing.
    function onZoneState(msg, callOpts) {
      var now = seconds(msg.t), events = [], z = {}, i;
      var unknown = (callOpts && callOpts.unknown) || {};
      for (i = 0; i < msg.zones.length; i++) z[msg.zones[i].id] = msg.zones[i];
      var standing = z.pickup.waiting_seat;
      var freeTotal = z.seat_a.tables_free + z.seat_b.tables_free;

      lastS = now;
      if (!unknown.queue) { lastQ = z.queue.people; remember(qSamples, now, lastQ); }
      if (!unknown.seat_a && !unknown.seat_b) { lastFree = freeTotal; remember(fSamples, now, freeTotal); }
      // a finished app drink waiting for its owner is no work for the bar
      if (!unknown.pickup) barSlack = z.pickup.drinks_waiting - (z.pickup.ready_app || 0) < BAR_SLACK;
      var out = outlook();

      for (i = open.length - 1; i >= 0; i--) {
        if (unknown[open[i].alert.zone] || !resolved(open[i], z, out)) continue;
        events.push({ kind: "resolved", id: open[i].alert.id });
        open.splice(i, 1);
      }
      expire(now, events);

      var order = standing >= STANDING_FIRST ? SEAT_ZONES.concat(["queue"]) : ["queue"].concat(SEAT_ZONES);
      for (i = 0; i < order.length; i++) {
        var id = order[i];
        if (unknown[id]) { since[id] = null; sinceEarly[id] = null; continue; }
        var basis = id === "queue" ? queueReady(z, out, now) : seatReady(z[id], standing, freeTotal, out, now);
        if (!basis || quietUntil[id] > now) continue;
        if (open.some(function (x) { return x.alert.zone === id; })) continue;
        var type = id === "queue" ? "take_orders" : "clear_tables";
        var inMin = id === "queue" ? out.queue_spill_min : out.tables_out_min;
        var asked = null;
        // While either seating camera's count is unknown, the clean tables in the shop are not known
        // either: with nobody standing, hold without asking (no question, no wait row).
        if ((ask || brake) && type === "clear_tables" && standing < 1 && !unknown.seat_a && !unknown.seat_b) {
          var key = z[id].dirty_tables + "/" + z[id].tables_free;
          var w = waitAsk[id];
          if (w && now < w.until_s && w.key === key) continue; // still waiting on the last answer
          asked = askForecast(id, z[id].dirty_tables, freeTotal, now, msg.t);
          if (asked.decision === "wait") {
            waitAsk[id] = { until_s: now + ASK_WAIT_S, key: key };
            events.push({ kind: "ask", ask: asked });
            continue;
          }
        } else if ((ask || brake) && type === "clear_tables" && standing < 1) continue;
        var who = pick(id, type, now);
        if (type === "take_orders" && (!barSlack || !who)) {
          if (lastNoticeS === null || now - lastNoticeS >= NOTICE_EVERY_S) {
            lastNoticeS = now;
            events.push({ kind: "notice", notice: {
              id: "n-" + pad4(++noticeSeq), type: "at_capacity", zone: "queue", why: atCapacityWhy(z, inMin, !barSlack), t: msg.t,
              who_why: barSlack ? nobodySpare(now) : "Lancar sends no one to the queue."
            } });
          }
          continue;
        }
        if (!who) continue;
        if (asked) waitAsk[id] = null;
        var alert = {
          id: "a-" + pad4(++seq),
          type: type,
          zone: id,
          to: who.name,
          why: type === "take_orders" ? queueWhy(z, basis, inMin, out) : tablesWhy(z[id], standing, freeTotal, basis, inMin),
          t: msg.t,
          who_why: whoWhy(who, id, now),
          basis: basis
        };
        if (who.role === "till") alert.pause_counter = true; // the door sign tells walk-ins the counter is back shortly
        if (basis === "trend") alert.in_min = inMin;
        if (asked) alert.ask = asked; // optional: the question to the forecast, its answer and the decision; ask.why is the reason to show
        open.push({ alert: alert, sent_s: now, early: basis === "trend" });
        events.push({ kind: "alert", alert: alert });
      }
      return events;
    }

    function queueReady(z, out, now) {
      var early = predictive && out.queue_spill_min !== null && out.queue_spill_min <= EARLY_MIN;
      return ready("queue", z.queue.people > QUEUE_ROOM, early, now);
    }

    function seatReady(zone, standing, freeTotal, out, now) {
      var worth = zone.dirty_tables >= DIRTY_MIN;
      var early = predictive && worth && out.tables_out_min !== null && out.tables_out_min <= EARLY_MIN;
      if (ask) return ready(zone.id, worth, early, now); // the forecast decides once the zone has been worth it for HOLD_S
      return ready(zone.id, worth && (standing >= 1 || freeTotal <= FREE_LOW), early, now);
    }

    // The question to the forecast and its answer, as a log record. The reason is plain words
    // with the engine's own numbers.
    function askForecast(id, dirty, freeTotal, now, t) {
      var src = ask || brake, ahead = src.aheadMin || ASK_AHEAD_MIN;
      var margin = brake ? 0 : typeof ask.margin === "number" ? ask.margin : ASK_MARGIN;
      var expected = src.expected(now, ahead) * src.sitInShare;
      var send = brake ? expected >= BRAKE_BELOW : freeTotal < expected + margin;
      var n = round1(expected); // one decimal, so the number shown agrees with the decision taken on the exact value
      var head = "Asked the forecast: " + (brake && !send ? "fewer than one sit-in customer" : n === 0 ? "hardly any sit-in customers" : "about " + plural(n, "sit-in customer", "sit-in customers")) +
        " in the next " + ahead + " min, " + plural(freeTotal, "clean table", "clean tables") + (margin ? " (" + margin + " kept spare)" : "");
      return {
        id: "q-" + pad4(++askSeq), t: t, zone: id,
        question: "How many sit-in customers are coming in the next " + ahead + " min?", ahead_min: ahead,
        expected: n, clean_tables: freeTotal, dirty_tables: dirty, margin: margin,
        decision: send ? "send" : "wait",
        why: head + ". " + (send ? "Clear " + ZONE_NAME[id] : "Wait")
      };
    }

    function queueNow(z, inMin) {
      var q = z.queue.people;
      if (q > QUEUE_ROOM) return "Queue is " + q + ", " + (q - QUEUE_ROOM) + " past the door";
      return "Queue is " + q + " and past the door in about " + plural(inMin, "minute", "minutes");
    }

    // The queue alert goes out only while the bar can make what it takes, so it says how the bar stands.
    function queueWhy(z, basis, inMin, out) {
      var s = queueNow(z, inMin), n = z.pickup.drinks_waiting;
      if (basis === "trend" && out.queue_per_min !== null) s += ", growing by about " + out.queue_per_min + " a minute";
      return s + ". The bar has " + (n === 0 ? "no drinks" : plural(n, "drink", "drinks")) + " waiting and can take more orders";
    }

    function atCapacityWhy(z, inMin, barFull) {
      if (!barFull) return queueNow(z, inMin) + ". Nobody is spare to take orders along the queue.";
      return queueNow(z, inMin) + ". The bar has " + plural(z.pickup.drinks_waiting, "drink", "drinks") +
        " waiting, so taking orders along the queue would only move the crowd to pickup.";
    }

    function tablesWhy(zone, standing, freeTotal, basis, inMin) {
      var s = plural(zone.dirty_tables, "dirty table", "dirty tables") + ", " +
        (standing >= 1 ? plural(standing, "person", "people") + " waiting for a seat"
          : freeTotal === 0 ? "no clean table left" : plural(freeTotal, "clean table", "clean tables") + " left");
      if (basis === "trend" && inMin > 0) s += ", none in about " + plural(inMin, "minute", "minutes");
      return s;
    }

    // For when no message arrives (a link outage): the alerts that have now gone unanswered too long.
    function sweep(nowS) { return expire(nowS, []); }

    // Call when a crew member answers. `by` is who is actually going. A late answer (to an alert
    // already marked missed) still counts: any newer alert for the same zone is withdrawn.
    // Returns the ids of the alerts this answer closed.
    function ack(id, by, nowS, zone) {
      var closed = [];
      for (var i = open.length - 1; i >= 0; i--) {
        if (open[i].alert.id !== id && open[i].alert.zone !== zone) continue;
        zone = open[i].alert.zone;
        closed.push(open[i].alert.id);
        open.splice(i, 1);
      }
      var gap = zone === "queue" ? QUEUE_GAP_S : AFTER_ACK_S;
      if (zone) {
        quietUntil[zone] = nowS + gap;
        skip[zone] = null;
      }
      busyUntil[by] = nowS + gap;
      if (named("bar").some(function (p) { return p.name === by; })) lastBarista = by;
      return closed;
    }

    return {
      onZoneState: onZoneState,
      sweep: sweep,
      ack: ack,
      candidates: candidates,
      outlook: outlook,
      open: function () { return open.map(function (o) { return o.alert; }); }
    };
  }

  // expected(nowS, aheadMin) for opts.askForecast: arrivals in the window from the hourly forecast
  // rows ({ hour, orders } per hour) only. Nothing else goes in, so on a morning that runs above the
  // forecast the answer is too low, as it would be in a real shop.
  function forecastArrivals(rows) {
    return function (nowS, aheadMin) {
      var total = 0, from = nowS, to = nowS + aheadMin * 60;
      while (from < to) {
        var hour = Math.floor(from / 3600), end = Math.min(to, (hour + 1) * 3600), perHour = 0;
        for (var i = 0; i < rows.length; i++) if (rows[i].hour === hour) perHour = rows[i].orders;
        total += perHour * (end - from) / 3600;
        from = end;
      }
      return total;
    };
  }

  return { create: create, forecastArrivals: forecastArrivals, ASK_AHEAD_MIN: ASK_AHEAD_MIN, ASK_MARGIN: ASK_MARGIN, zoneName: function (id) { return ZONE_NAME[id] || id; }, seconds: seconds, MISS_AFTER_S: MISS_AFTER_S, QUEUE_ROOM: QUEUE_ROOM,
    // For callers that let the till person help: the counter may pause while this few are queueing. Chosen on mornings 1 to 30.
    TILL_SPARE_AT: 4 };
})();
