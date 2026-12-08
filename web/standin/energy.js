// web/standin/energy.js
// Stand-in energy engine for the Lancar demo: Seating B is the zone that closes.
// Plain <script> file, no modules, no DOM. Loads in the browser and in node.
//
//   window.LancarEnergy.plan(zoneStates, forecast, state) -> [{zone, action, setpoint_c, reason}]
//   window.LancarEnergy.kwh(log)                          -> { baseline, lancar }
//
// Stand-in until the energy owner's engine lands: the rules below are a readable
// version of the shop policy, not a learned controller.
(function () {
  "use strict";

  var STEP_S = 2;                 // one zone-state message every 2 simulated seconds
  var OPEN_SETPOINT = 24;         // what a zone runs at while it is in use
  var ECO_SETPOINT = 26;          // what a closed zone idles at
  var HOT_C = 26;                 // above this an occupied zone is uncomfortable
  var RUSH_ORDERS = 35;           // an hour at or above this is a rush
  var CLOSE_AFTER_S = 5 * 60;     // Seating B empty this long and A has room -> close
  var ECO_AFTER_S = 12 * 60;      // closed and empty this long -> eco
  var OFF_AFTER_S = 30 * 60;      // closed and empty this long, quiet forecast -> off
  var TABLES_TIGHT = 2;           // this few clean tables in Seating A counts as busy
  var TABLES_ROOMY = 3;           // at least this many clean tables and B can close
  var SEAT_A = "seat_a";
  var SEAT_B = "seat_b";

  var ZONE_NAMES = { queue: "the queue", pickup: "pickup", seat_a: "Seating A", seat_b: "Seating B" };

  function zoneName(id) {
    return ZONE_NAMES[id] || String(id);
  }

  function lastOf(list) {
    return list[list.length - 1];
  }

  function zoneById(message, id) {
    var zones = (message && message.zones) || [];
    for (var i = 0; i < zones.length; i++) {
      if (zones[i] && zones[i].id === id) return zones[i];
    }
    return null;
  }

  function sensorById(message, id) {
    var sensors = (message && message.sensors) || [];
    for (var i = 0; i < sensors.length; i++) {
      if (sensors[i] && sensors[i].zone === id) return sensors[i];
    }
    return null;
  }

  function peopleIn(message, id) {
    var zone = zoneById(message, id);
    return zone ? Number(zone.people) || 0 : 0;
  }

  function msOf(message) {
    var parsed = Date.parse(String((message && message.t) || ""));
    return isNaN(parsed) ? null : parsed;
  }

  // Wall-clock hour of the message. The stamp carries the shop's offset (+08:00),
  // so read the hour off the string instead of converting through UTC.
  function hourOf(message) {
    var match = /T(\d{2}):\d{2}/.exec(String((message && message.t) || ""));
    return match ? parseInt(match[1], 10) : null;
  }

  function dateOf(message) {
    var match = /^(\d{4}-\d{2}-\d{2})/.exec(String((message && message.t) || ""));
    return match ? match[1] : null;
  }

  function clock(hour) {
    return (hour < 10 ? "0" : "") + hour + ":00";
  }

  function tables(n) {
    return n + (n === 1 ? " clean table" : " clean tables");
  }

  function action(zone, name, setpoint, reason) {
    return { zone: zone, action: name, setpoint_c: setpoint, reason: reason };
  }

  // Was this zone empty for the whole window ending at the newest message?
  // Returns false when the log does not reach back that far, so a short log can
  // never look like a long quiet spell.
  function emptyFor(zoneStates, zoneId, seconds) {
    if (!zoneStates.length) return false;
    var nowMs = msOf(lastOf(zoneStates));
    var firstMs = msOf(zoneStates[0]);
    if (nowMs === null || firstMs === null) return false;
    var from = nowMs - seconds * 1000;
    if (firstMs > from) return false;
    for (var i = zoneStates.length - 1; i >= 0; i--) {
      var at = msOf(zoneStates[i]);
      if (at === null) return false;
      if (at < from) break;
      if (peopleIn(zoneStates[i], zoneId) > 0) return false;
    }
    return true;
  }

  // The forecast row for one hour, preferring the day of the newest message.
  function rowFor(forecast, dateStr, hour) {
    if (!forecast || !forecast.length) return null;
    var fallback = null;
    for (var i = 0; i < forecast.length; i++) {
      var row = forecast[i];
      if (!row || row.hour !== hour) continue;
      if (dateStr && row.date === dateStr) return row;
      if (!fallback) fallback = row;
    }
    return fallback;
  }

  // Biggest rush in [hour, hour + span), or null when those hours are quiet.
  function rushSoon(forecast, dateStr, hour, span) {
    if (hour === null) return null;
    var worst = null;
    for (var k = 0; k < span; k++) {
      var row = rowFor(forecast, dateStr, hour + k);
      if (row && Number(row.orders) >= RUSH_ORDERS && (!worst || Number(row.orders) > Number(worst.orders))) {
        worst = row;
      }
    }
    return worst;
  }

  function plan(zoneStates, forecast, state) {
    var actions = [];
    if (!zoneStates || !zoneStates.length) return actions;

    var now = lastOf(zoneStates);
    var hour = hourOf(now);
    var day = dateOf(now);
    var sensorB = sensorById(now, SEAT_B);
    var modeB = (sensorB && sensorB.ac) || "on";
    var flaggedClosed = !!(state && state.closed && state.closed[SEAT_B]);
    var closed = flaggedClosed || modeB === "off" || modeB === "eco";

    var zoneA = zoneById(now, SEAT_A);
    var freeA = zoneA ? Number(zoneA.tables_free) || 0 : TABLES_ROOMY;

    // Rule 1: rush coming, from the forecast or from Seating A running out of tables.
    var rushRow = rushSoon(forecast, day, hour, 2);
    var tablesTight = freeA <= TABLES_TIGHT;
    var seatingBAction = null;

    if (rushRow || tablesTight) {
      if (modeB !== "on") {
        var why = rushRow
          ? Number(rushRow.orders) + " orders forecast for " + clock(rushRow.hour) + ", opening Seating B to pre-cool"
          : "only " + tables(freeA) + " free in Seating A, opening Seating B";
        seatingBAction = action(SEAT_B, "reopen", OPEN_SETPOINT, why);
      }
    } else if (!closed) {
      // Rule 2: everyone fits in Seating A, so shut Seating B down.
      if (emptyFor(zoneStates, SEAT_B, CLOSE_AFTER_S) && freeA >= TABLES_ROOMY) {
        seatingBAction = action(SEAT_B, "close", OPEN_SETPOINT,
          "Seating B empty for 5 minutes and Seating A has " + tables(freeA) + " free, closing it");
      }
    } else if (modeB !== "off") {
      // Rule 3 then rule 4: idle down in steps, never skipping straight to off.
      var quiet = !rushSoon(forecast, day, hour, 3);
      if (modeB !== "eco" && emptyFor(zoneStates, SEAT_B, ECO_AFTER_S)) {
        seatingBAction = action(SEAT_B, "eco", ECO_SETPOINT,
          "Seating B empty for 12 minutes, " + (quiet
            ? "no rush expected before " + clock(hour === null ? 0 : hour + 2)
            : "saving energy until the next rush"));
      } else if (emptyFor(zoneStates, SEAT_B, OFF_AFTER_S) && quiet) {
        // Off keeps the eco setpoint: it is what the zone resumes at when reopened.
        seatingBAction = action(SEAT_B, "off", ECO_SETPOINT,
          "Seating B empty for 30 minutes and no rush expected before " + clock(hour === null ? 0 : hour + 2) + ", AC off");
      }
    }

    if (seatingBAction) actions.push(seatingBAction);

    // Rule 5: comfort guard. An occupied zone above 26 C never sits in eco or off.
    var sensors = now.sensors || [];
    for (var i = 0; i < sensors.length; i++) {
      var sensor = sensors[i];
      if (!sensor) continue;
      if (seatingBAction && sensor.zone === SEAT_B) continue;   // already handled above
      if (sensor.ac === "on") continue;
      if (!(Number(sensor.temp_c) > HOT_C)) continue;
      if (peopleIn(now, sensor.zone) <= 0) continue;
      actions.push(action(sensor.zone, "on", OPEN_SETPOINT,
        zoneName(sensor.zone) + " is " + sensor.temp_c + " \u00b0C with the AC in " + sensor.ac + ", turning it back on"));
    }

    // Rule 6: queue, pickup and Seating A are left alone while the shop is open.
    return actions;
  }

  function kwh(log) {
    var hours = STEP_S / 3600;
    var baseline = 0;
    var lancar = 0;
    var messages = log || [];
    for (var i = 0; i < messages.length; i++) {
      var sensors = (messages[i] && messages[i].sensors) || [];
      for (var j = 0; j < sensors.length; j++) {
        var sensor = sensors[j] || {};
        baseline += (Number(sensor.kw_baseline) || 0) * hours;
        lancar += (Number(sensor.kw) || 0) * hours;
      }
    }
    return { baseline: round3(baseline), lancar: round3(lancar) };
  }

  function round3(value) {
    return Math.round(value * 1000) / 1000;
  }

  var root = typeof window !== "undefined" ? window : globalThis;
  root.LancarEnergy = { plan: plan, kwh: kwh, STANDIN: true };
})();
