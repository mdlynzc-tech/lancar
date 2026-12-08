/* LancarRules: Lancar's live decision rule. Reads zone-state messages only, decides when a
   seating zone needs a crew member and who can be spared. No DOM, so the same code runs on the
   dashboard and in the headless before/after runs. */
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

  var ZONE_NAME = { seat_a: "Seating A", seat_b: "Seating B", queue: "Queue", pickup: "Pickup" };
  var SEAT_ZONES = ["seat_a", "seat_b"];


  function seconds(t) { return (Date.parse(t) - DAY0_MS) / 1000; }
  function pad4(n) { var s = String(n); while (s.length < 4) s = "0" + s; return s; }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  function create(opts) {
    opts = opts || {};
    var roster = opts.crew || LancarSim.defaultCrew(); // [{ name, role, from_s }]
    var seq = 0;
    var since = {};      // zone -> when the condition started to hold
    var quietUntil = {}; // zone -> no new alert before this time
    var skip = {};       // zone -> name that did not answer last time
    var busyUntil = {};  // name -> working on an acknowledged alert until this time
    var open = [];       // alerts sent and not yet answered: { alert, sent_s }

    // Who can be spared right now. A floater costs nothing, so a floater goes first.
    // With no floater on the floor, a barista goes: a slower drink is better than a customer
    // walking out. The till person never leaves the till.
    function pick(zone, now) {
      var roles = ["floater", "bar"], fallback = null;
      for (var r = 0; r < roles.length; r++) {
        for (var i = 0; i < roster.length; i++) {
          var p = roster[i];
          if (p.role !== roles[r] || now < p.from_s || busyUntil[p.name] > now) continue;
          if (open.some(function (o) { return o.alert.to === p.name; })) continue; // one alert per person at a time
          if (skip[zone] === p.name) { fallback = fallback || p; continue; }
          return p;
        }
      }
      return fallback;
    }

    // Everyone who could take this alert, the chosen person first.
    function candidates(alert, now) {
      var out = [alert.to];
      for (var i = 0; i < roster.length; i++) {
        if (out.indexOf(roster[i].name) < 0 && roster[i].role !== "till" && now >= roster[i].from_s) out.push(roster[i].name);
      }
      return out;
    }

    // Returns a list of events: { kind: "alert", alert } | { kind: "resolved" | "missed", id }.
    function onZoneState(msg) {
      var now = seconds(msg.t), events = [], z = {}, i;
      for (i = 0; i < msg.zones.length; i++) z[msg.zones[i].id] = msg.zones[i];
      var standing = z.pickup.waiting_seat;
      var freeTotal = z.seat_a.tables_free + z.seat_b.tables_free;

      for (i = open.length - 1; i >= 0; i--) {
        var o = open[i];
        if (z[o.alert.zone].dirty_tables < RESOLVE_BELOW) {
          open.splice(i, 1);
          events.push({ kind: "resolved", id: o.alert.id });
        } else if (now - o.sent_s >= MISS_AFTER_S) {
          open.splice(i, 1);
          skip[o.alert.zone] = o.alert.to;
          quietUntil[o.alert.zone] = now + AFTER_MISS_S;
          events.push({ kind: "missed", id: o.alert.id });
        }
      }

      for (i = 0; i < SEAT_ZONES.length; i++) {
        var id = SEAT_ZONES[i], zone = z[id];
        var holds = zone.dirty_tables >= DIRTY_MIN && (standing >= 1 || freeTotal <= FREE_LOW);
        since[id] = holds ? (since[id] == null ? now : since[id]) : null;
        if (!holds || now - since[id] < HOLD_S || quietUntil[id] > now) continue;
        if (open.some(function (x) { return x.alert.zone === id; })) continue;
        var who = pick(id, now);
        if (!who) continue;
        var to = who.name;
        var alert = {
          id: "a-" + pad4(++seq),
          type: "clear_tables",
          zone: id,
          to: to,
          why: plural(zone.dirty_tables, "dirty table", "dirty tables") + ", " +
            (standing >= 1 ? plural(standing, "person", "people") + " waiting for a seat"
              : plural(freeTotal, "clean table", "clean tables") + " left"),
          t: msg.t
        };
        open.push({ alert: alert, sent_s: now });
        events.push({ kind: "alert", alert: alert });
      }
      return events;
    }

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
      if (zone) {
        quietUntil[zone] = nowS + AFTER_ACK_S;
        skip[zone] = null;
      }
      busyUntil[by] = nowS + AFTER_ACK_S;
      return closed;
    }

    return {
      onZoneState: onZoneState,
      ack: ack,
      candidates: candidates,
      open: function () { return open.map(function (o) { return o.alert; }); }
    };
  }

  return { create: create, zoneName: function (id) { return ZONE_NAME[id] || id; }, seconds: seconds, MISS_AFTER_S: MISS_AFTER_S };
})();
