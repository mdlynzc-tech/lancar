// web/standin/energy-engine-mode.js
// Opt-in mode: the energy owner's engine (src/energy/engine.js) runs the air-conditioning,
// behind the same window.LancarEnergy = { plan, kwh } the energy panel already calls.
// Plain <script> file, no modules, no DOM. Loads nothing itself.
//
// web/index.html loads this file, her four scripts and install() by default. With ?energy=standin,
// or in the guided run (?tour=1) without &energy=engine, none of it loads and the stand-in rules run.
//
// Only the seating zones (seat_a, seat_b) are acted on; the queue and pickup units stay on, because
// the queue zone's people count leaves out the person at the till.
//
// What this file translates:
//   - the page passes the zone-state LOG; her engine wants ONE message whose zones carry
//     empty_duration_minutes. We take the newest message and work the minutes out of the log.
//   - the page passes HOURLY forecast rows ({ date, hour, orders }); her engine wants per zone
//     { zone, minutes_until_rush, predicted_demand }. Mapping, using the stand-in's own rush limit:
//       an hour with orders >= 35 is a rush   -> predicted_demand "high"
//       no rush hour left today in the rows   -> predicted_demand "low", minutes_until_rush unset
//       "medium" is never sent: her rules only act on "high", and we have no second cut-off to back it.
//     minutes_until_rush is the time to the START of the first rush hour (0 inside a rush hour).
//     The forecast is for the whole shop, so every zone gets the same entry.
//   - her options: rules.demoNeverOff = true, passed through options.config (her files unchanged),
//     so a zone empty for 30 minutes stays on eco at 26 °C instead of being switched off.
//   - her plan() returns one entry per zone on every call; the panel wants changes only. We compare
//     each entry with the unit's mode in the newest message and return only the ones that differ,
//     in the page's vocabulary: her "eco" -> "eco", her "reopen" (keep the zone running) -> "on".
//     Her "close" means "switch the unit off"; with demoNeverOff she does not emit it, and if she
//     ever did this mode ignores it: the page never switches a unit off.
//     Setpoint: "eco" keeps her setpoint_c (26 °C). For "on" we use her config's normalSetpointC
//     (24 °C), because her reopen repeats the unit's current setpoint, which is 26 °C for a unit
//     coming out of eco.
//   - a zone with no sensor in the message is left as it is (her engine says "no change" too).
//   - kwh stays the stand-in's sum of the simulated meters, so the totals match the rest of the page.
(function () {
  "use strict";

  var RUSH_ORDERS = 35;   // same rush limit as web/standin/energy.js
  var ACTS_ON = { seat_a: true, seat_b: true };

  // Display only: her reasons write "26 C"; the page writes "26 °C".
  function degrees(text) { return String(text).replace(/(\d) C\b/g, "$1 °C"); }

  function lastOf(list) { return list[list.length - 1]; }

  function msOf(message) {
    var parsed = Date.parse(String((message && message.t) || ""));
    return isNaN(parsed) ? null : parsed;
  }

  function peopleIn(message, id) {
    var zones = (message && message.zones) || [];
    for (var i = 0; i < zones.length; i++) if (zones[i] && zones[i].id === id) return Number(zones[i].people) || 0;
    return 0;
  }

  function sensorById(message, id) {
    var sensors = (message && message.sensors) || [];
    for (var i = 0; i < sensors.length; i++) if (sensors[i] && sensors[i].zone === id) return sensors[i];
    return null;
  }

  // Whole minutes the zone has been empty, ending at the newest message. When the zone was empty
  // for the whole log, this is the log's length: a lower bound, never a guess beyond it.
  function emptyMinutes(log, id) {
    var nowMs = msOf(lastOf(log));
    if (nowMs === null) return null;
    var since = null;
    for (var i = log.length - 1; i >= 0; i--) {
      if (peopleIn(log[i], id) > 0) break;
      var at = msOf(log[i]);
      if (at === null) break;
      since = at;
    }
    return since === null ? 0 : Math.floor((nowMs - since) / 60000);
  }

  // "2026-12-09T09:12:04+08:00" -> date and minutes past midnight, read off the string (shop time).
  function clockOf(message) {
    var m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(String((message && message.t) || ""));
    return m ? { date: m[1], minute: parseInt(m[2], 10) * 60 + parseInt(m[3], 10) } : null;
  }

  function shopForecast(rows, message) {
    var now = clockOf(message);
    if (!rows || !rows.length || !now) return null;
    var today = rows.filter(function (r) { return r && r.date === now.date; });
    if (!today.length) today = rows;
    var hourNow = Math.floor(now.minute / 60);
    var next = null;
    today.forEach(function (r) {
      if (Number(r.hour) >= hourNow && Number(r.orders) >= RUSH_ORDERS && (next === null || Number(r.hour) < next)) next = Number(r.hour);
    });
    if (next === null) return { predicted_demand: "low" };
    return { minutes_until_rush: Math.max(0, next * 60 - now.minute), predicted_demand: "high" };
  }

  function create(standin, engine, configApi) {
    var config = configApi.createConfig({ rules: { demoNeverOff: true } });
    var normalSetpoint = config.rules.normalSetpointC;

    function plan(zoneStates, forecastRows) {
      var actions = [];
      if (!zoneStates || !zoneStates.length) return actions;
      var now = lastOf(zoneStates);
      // Copies: the log's messages are shared with the rest of the page.
      var zones = (now.zones || []).map(function (z) {
        var copy = {};
        for (var k in z) copy[k] = z[k];
        copy.empty_duration_minutes = emptyMinutes(zoneStates, z.id);
        return copy;
      });
      var shop = shopForecast(forecastRows, now);
      var forecast = shop ? zones.map(function (z) {
        var row = { zone: z.id };
        for (var k in shop) row[k] = shop[k];
        return row;
      }) : null;
      var message = { t: now.t, outlet: now.outlet, source: now.source, zones: zones, sensors: now.sensors || [] };
      var entries = engine.plan(message, forecast, { config: config }) || [];
      for (var i = 0; i < entries.length; i++) {
        var e = entries[i];
        var sensor = sensorById(now, e.zone);
        if (!sensor || !ACTS_ON[e.zone]) continue;
        var want = e.action === "eco" ? "eco" : e.action === "reopen" ? "on" : null;
        if (!want || sensor.ac === want) continue;
        actions.push({ zone: e.zone, action: want, setpoint_c: want === "eco" ? e.setpoint_c : normalSetpoint, reason: degrees(e.reason) });
      }
      return actions;
    }

    return {
      plan: plan, kwh: standin.kwh, ENGINE_MODE: true,
      // Her eco rule, for the panel's "Nothing yet" line.
      ECO_AFTER_MIN: config.rules.ecoVacancyMinMinutes, ECO_C: config.rules.ecoSetpointC
    };
  }

  var root = typeof window !== "undefined" ? window : globalThis;
  root.LancarEnergyEngineMode = {
    create: create,
    // Called by web/index.html after her scripts, so it wins over the global her energy/energy.js sets.
    install: function () {
      root.LancarEnergy = create(root.LancarEnergyStandin, root.LancarEnergyEngine, root.LancarEnergyConfig);
    }
  };
})();
