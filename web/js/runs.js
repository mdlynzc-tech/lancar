/* LancarRuns: repeated headless runs, with and without Lancar, on the same customers.
   Same seed = same arrival list, so the only difference between the two runs is what Lancar does.
   No DOM. Used by web/tests/run-before-after.js (node) and by the page. */
window.LancarRuns = (function () {
  "use strict";

  var STEPS_PER_MIN = 30;
  var SCENARIO_AT_MIN = 40; // the scenario starts 40 minutes in (08:10), inside the forecast rush

  // The roster Lancar plans for a forecast rush: one extra part-timer on the floor from the start.
  function plannedCrew(startS) {
    return LancarSim.defaultCrew(startS).concat([{ name: "Faiz", role: "floater", from_s: 0 }]);
  }

  // The rules as the page runs them. opts.fm: "forecast" (not given: the default, the floor manager
  // asks the forecast before clearing tables), "brake" or "off" (the earlier rule, live counts only).
  // The forecast question reads opts.rateCurve, the plain hourly forecast, never a scenario's extras.
  function rulesOptions(crew, opts) {
    var o = { crew: crew, predictive: !!opts.predictive, tillSpareAt: opts.tillSpareAt };
    var fm = opts.fm == null ? "forecast" : opts.fm;
    if (fm === "off") return o;
    var question = {
      aheadMin: LancarRules.ASK_AHEAD_MIN, sitInShare: LancarSim.DINE_IN_SHARE,
      expected: LancarRules.forecastArrivals(opts.rateCurve || LancarSim.defaultRateCurve())
    };
    if (fm === "brake") o.forecastBrake = question;
    else o.askForecast = Object.assign({ margin: LancarRules.ASK_MARGIN }, question);
    return o;
  }

  // opts: { seed, minutes, scenario, alerts (bool), plan (bool), predictive (bool), roundOrders (bool), ackDelayS, rateCurve, link }
  // link: optional LancarLink settings; the rules then see each message only when the link delivers it.
  function runOne(opts) {
    var crew = opts.plan ? plannedCrew(opts.startS) : LancarSim.defaultCrew(opts.startS);
    var sim = LancarSim.create({ seed: opts.seed, rateCurve: opts.rateCurve, crew: crew, startS: opts.startS, rounds: opts.rounds, roundOrders: opts.roundOrders, onlineShare: opts.onlineShare, roundsAlways: opts.roundsAlways, appDineIn: opts.appDineIn });
    var rules = opts.alerts ? LancarRules.create(rulesOptions(crew, opts)) : null;
    var ackDelayS = opts.ackDelayS == null ? 8 : opts.ackDelayS;
    var pending = []; // { alert, at_s }
    var alerts = 0, acked = 0, firstAlertS = null, queueAlerts = 0, notices = 0;
    var inbox = [];
    var link = rules && opts.link && window.LancarLink ? LancarLink.create({ seed: opts.seed, deliver: function (m) { inbox.push(m); } }) : null;
    if (link) link.set(opts.link);
    var steps = Math.round(opts.minutes * STEPS_PER_MIN);
    for (var i = 0; i < steps; i++) {
      if (opts.scenario && i === SCENARIO_AT_MIN * STEPS_PER_MIN) sim.scenario(opts.scenario);
      sim.step();
      if (!rules) continue;
      var msg = sim.zoneState(), now = LancarRules.seconds(msg.t);
      var arrived = [msg];
      if (link) { link.send(msg, now); link.tick(now + 2 - 0.001); arrived = inbox; inbox = []; } // 2 s = one message step
      for (var k = 0; k < arrived.length; k++) {
        var events = rules.onZoneState(arrived[k]);
        for (var e = 0; e < events.length; e++) {
          if (events[e].kind === "notice") { notices++; continue; } // information for the manager, nobody is sent
          if (events[e].kind === "alert") {
            alerts++; pending.push({ alert: events[e].alert, at_s: now + ackDelayS });
            if (events[e].alert.type === "take_orders") queueAlerts++;
            if (firstAlertS === null) firstAlertS = now;
          }
          else pending = pending.filter(function (p) { return p.alert.id !== events[e].id; });
        }
      }
      for (var p = pending.length - 1; p >= 0; p--) {
        if (now < pending[p].at_s) continue;
        var a = pending[p].alert, who = rules.candidates(a, now), sent = null;
        for (var c = 0; c < who.length && !sent; c++) if (sim.dispatch(who[c], a.type, a.zone)) sent = who[c];
        rules.ack(a.id, sent || a.to, now);
        if (sent) acked++;
        pending.splice(p, 1);
      }
    }
    var m = sim.metrics();
    m.alerts = alerts;
    m.dispatches = acked;
    m.first_alert_s = firstAlertS;
    if (rules) { m.queue_alerts = queueAlerts; m.notices = notices; }
    if (link) { var ls = link.stats(); m.link_dropped_share = ls.sent ? Math.round(1000 * ls.dropped / ls.sent) / 1000 : 0; }
    return m;
  }

  function quantile(sorted, q) {
    var pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
  }

  function summarise(rows, keys) {
    var out = {};
    keys.forEach(function (k) {
      var v = rows.map(function (r) { return r[k]; }).sort(function (a, b) { return a - b; });
      out[k] = {
        median: Math.round(quantile(v, 0.5) * 100) / 100,
        p25: Math.round(quantile(v, 0.25) * 100) / 100,
        p75: Math.round(quantile(v, 0.75) * 100) / 100,
        min: v[0], max: v[v.length - 1]
      };
    });
    return out;
  }

  var KEYS = ["served", "wait_min_avg", "drink_min_avg", "dirty_table_min", "standing_min", "walkouts", "turned_away", "lost"];
  // The roster plan (extra part-timer) and the live alerts, each on or off, plus a crew that
  // reacts to the queue by itself, so the queue alert is measured against the strongest habit too.
  var ARMS = [
    { id: "without_lancar", plan: false, alerts: false },
    { id: "alerts_only", plan: false, alerts: true },
    { id: "plan_only", plan: true, alerts: false },
    { id: "plan_and_alerts", plan: true, alerts: true },
    // No Lancar, but the crew opens the second order point by itself on the floater's round.
    { id: "crew_order_point", plan: false, alerts: false, roundOrders: true }
  ];

  // opts: { seeds: [..], minutes, scenario, ackDelayS, predictive }
  function compare(opts) {
    var ackDelayS = opts.ackDelayS == null ? 8 : opts.ackDelayS;
    var out = {
      scenario: opts.scenario || "normal_day", minutes: opts.minutes, seeds: opts.seeds, ack_delay_s: ackDelayS,
      summary: {}, seeds_better_than_without: {}, runs: {}
    };
    ARMS.forEach(function (arm) {
      out.runs[arm.id] = opts.seeds.map(function (seed) {
        var m = runOne({ seed: seed, minutes: opts.minutes, scenario: opts.scenario, plan: arm.plan, alerts: arm.alerts,
          ackDelayS: ackDelayS, rateCurve: opts.rateCurve, startS: opts.startS, rounds: opts.rounds, predictive: opts.predictive, roundOrders: arm.roundOrders, onlineShare: opts.onlineShare, fm: opts.fm });
        m.seed = seed;
        return m;
      });
      out.summary[arm.id] = summarise(out.runs[arm.id], KEYS.concat(arm.alerts ? ["alerts", "dispatches", "queue_alerts", "notices"] : []));
      if (arm.id === "without_lancar") return;
      // "better" = more served; for everything else, lower is better
      var better = {}, base = out.runs.without_lancar;
      KEYS.forEach(function (k) {
        better[k] = out.runs[arm.id].filter(function (m, i) { return k === "served" ? m[k] > base[i][k] : m[k] < base[i][k]; }).length;
      });
      out.seeds_better_than_without[arm.id] = better;
    });
    return out;
  }

  // The same customers with live alerts, once per link setting. links: { name: settings }
  function compareLinks(opts) {
    var out = { summary: {}, runs: {} };
    Object.keys(opts.links).forEach(function (name) {
      out.runs[name] = opts.seeds.map(function (seed) {
        var m = runOne({ seed: seed, minutes: opts.minutes, scenario: opts.scenario, plan: false, alerts: true,
          ackDelayS: opts.ackDelayS, rateCurve: opts.rateCurve, startS: opts.startS, rounds: opts.rounds, link: opts.links[name], predictive: opts.predictive, fm: opts.fm });
        m.seed = seed;
        return m;
      });
      out.summary[name] = summarise(out.runs[name].filter(function (m) { return m.first_alert_s !== null; }), KEYS.concat(["alerts", "dispatches", "first_alert_s"]));
    });
    return out;
  }

  return { runOne: runOne, compare: compare, compareLinks: compareLinks, plannedCrew: plannedCrew, ARMS: ARMS, KEYS: KEYS };
})();
