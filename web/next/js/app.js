/* The new view on the same engine. This is web/js/app.js with the data paths and the drawing
   changed, and nothing else: the simulation, the rules and the order things are mounted in are
   the same, so both pages play the same morning. window.LancarApp is the same too. */
(function () {
  "use strict";

  var STEPS_PER_REAL_SECOND = 30; // speed 1x: one real second is one simulated minute (30 steps)
  var REAL_TIME_STEPS = 0.5;      // one simulated second per real second (a step is 2 simulated seconds)
  var STEP_S = 2;                 // simulated seconds between two zone-state messages
  var DEMO_DATE = "2026-12-09";
  var WARM_MIN = 20;              // the visitor joins a shop that has already been open this long
  var PART_TIMER = { name: "Faiz", role: "floater", from_s: 0 };
  var CUT_S = 90;                 // how long "Cut the feed" keeps the link down
  var COVER_ZONE = "seat_b";      // the sensor the "Block a sensor" button covers

  function query(re) { var m = re.exec(window.location.search); return m ? m[1] : null; }

  function getJson(url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ": " + r.status);
      return r.json();
    });
  }

  // The data files, fetched fresh when the page is served over http. Opened from disk (file://)
  // a browser refuses the fetch, so the copy in data/bundle.js is used instead.
  function loadData() {
    var b = window.LancarData || {};
    function or(url, fallback) {
      if (typeof fetch !== "function" || window.location.protocol === "file:") return Promise.resolve(fallback || null);
      return getJson(url).catch(function () { return fallback || null; });
    }
    return Promise.all([
      or("data/forecast.json", b.forecast), or("data/roster.json", b.roster), or("data/forecast-report.json", b.report),
      or("../results/before-after.json", b.beforeAfter), or("../results/energy-day.json", b.energyDay),
      or("../results/before-after-app.json", b.beforeAfterApp)
    ]).then(function (p) {
      return { forecast: p[0], roster: p[1], report: p[2], beforeAfter: p[3], energyDay: p[4], beforeAfterApp: p[5] };
    });
  }

  function init(data) {
    var tourOn = !!window.LancarTour && query(/[?&]tour=(1)\b/) === "1";
    var plan = tourOn ? LancarTour.PLAN : {};
    var seed = parseInt(query(/[?&]seed=(\d+)/) || plan.seed || "7", 10);
    var topic = query(/[?&]topic=([A-Za-z0-9_-]{8,64})/); // the team's own phone, never in the repo
    var start = /^(\d{1,2}):(\d{2})$/.exec(decodeURIComponent(query(/[?&]start=([0-9:%A]+)/) || "") || plan.start || "");
    var lunch = query(/[?&]curve=(lunch)\b/) === "lunch"; // a hand-made midday peak instead of the forecast
    var startS = start ? parseInt(start[1], 10) * 3600 + parseInt(start[2], 10) * 60 : lunch ? 11.5 * 3600 : LancarSim.DEFAULT_START_S;

    // Arrivals come from the forecast: the same hourly numbers the Plan-ahead tab shows.
    var hasForecast = data.forecast && data.forecast.rows && data.forecast.rows.length;
    var forecastRows = hasForecast ? LancarPlan.rowsFor(data.forecast, DEMO_DATE, "base") : [];
    var rateCurve = lunch ? LancarSim.lunchRateCurve() : forecastRows.length ? forecastRows : undefined;
    // By default the floor manager asks the forecast before clearing tables. Its question reads
    // only the hourly rows the shop runs on, never a Sudden rush. The sit-in share is the
    // simulation's constant; a real shop would take it from its own till history.
    // ?fm=off: the earlier rule, which decides from the live counts alone.
    // ?fm=brake: the earlier trigger, and the same question may only make Lancar wait.
    // The guided run keeps the earlier rule, because its captions are timed to those alerts,
    // unless ?fm=forecast or ?fm=brake is given with it.
    var fmAsked = query(/[?&]fm=(forecast|brake|off)\b/);
    var fm = fmAsked === "off" ? null : fmAsked || (tourOn ? null : "forecast");
    var question = fm ? {
      aheadMin: LancarRules.ASK_AHEAD_MIN, sitInShare: LancarSim.DINE_IN_SHARE,
      expected: LancarRules.forecastArrivals(rateCurve || LancarSim.defaultRateCurve())
    } : null;
    var askForecast = fm === "forecast" ? Object.assign({ margin: LancarRules.ASK_MARGIN }, question) : null;
    var forecastBrake = fm === "brake" ? question : null;

    // Two buses: what leaves the shop, and what Lancar receives. The link between them stands in
    // for the network; by default it passes everything straight through.
    var shopBus = LancarBus.create();
    var bus = LancarBus.create();
    var link = window.LancarLink ? LancarLink.create({ seed: seed, deliver: function (msg) { bus.publish("zone-state", msg); } }) : null;
    if (link) link.set(LancarLink.PRESETS.lane);

    // A blocked sensor keeps reporting the last count it saw: the message keeps its shape, and a
    // separate health message tells Lancar not to trust that zone.
    var lastZones = {}, covered = {};
    function withBlockedSensors(msg) {
      var zones = [], any = false, i;
      for (i = 0; i < msg.zones.length; i++) {
        var z = msg.zones[i];
        if (covered[z.id]) { zones.push(covered[z.id]); any = true; } else { zones.push(z); lastZones[z.id] = z; }
      }
      if (!any) return msg;
      return { t: msg.t, outlet: msg.outlet, source: msg.source, zones: zones, sensors: msg.sensors };
    }
    shopBus.subscribe("zone-state", function (msg) {
      msg = withBlockedSensors(msg);
      if (!link) { bus.publish("zone-state", msg); return; }
      var nowS = LancarRules.seconds(msg.t);
      link.send(msg, nowS);
      link.tick(nowS + STEP_S - 0.001); // whatever arrives before the next message is on time for it
    });

    // The floater's shift starts at 08:20, or 50 minutes after a later start.
    var crewFrom = Math.max(startS, LancarSim.DEFAULT_START_S);
    var crew = LancarSim.defaultCrew(crewFrom);
    // One order in three comes in on the app, in both shops (see LancarSim.APP_SHARE).
    var appShare = LancarSim.APP_SHARE;
    var sim = LancarSim.create({ seed: seed, bus: shopBus, crew: crew, startS: startS, rateCurve: rateCurve, onlineShare: appShare });

    // The same shift without Lancar: same customers, same crew, no alerts, every unit left on.
    // It takes every step and every scenario the live shop takes, so the two stay comparable.
    var shadow = LancarSim.create({ seed: seed, crew: LancarSim.defaultCrew(crewFrom), startS: startS, rateCurve: rateCurve, onlineShare: appShare });
    var liveStep = sim.step, liveScenario = sim.scenario;
    sim.step = function () { liveStep(); shadow.step(); };
    sim.scenario = function (name) { shadow.scenario(name); return liveScenario(name); };

    // Both shops side by side, for the "This shift so far" table and the guided run's captions.
    function withQueue(shop) { var m = shop.metrics(), out = {}; for (var k in m) out[k] = m[k]; out.queue_now = shop.state().queue.length; return out; }
    // The kWh in the comparison is the Energy tab's own total, so the two screens show one figure.
    function compare() {
      var x = { live: withQueue(sim), base: withQueue(shadow) };
      var e = energy && energy.totals ? energy.totals() : null;
      if (e && e.baseline > 0) { x.live.kwh = e.lancar; x.base.kwh = e.baseline; }
      return x;
    }

    var floor = LancarTwin.create(document.getElementById("twin"));
    var dash = LancarDash.create({
      bus: bus, sim: sim, crew: crew, topic: topic, root: document.getElementById("dashboard"), phoneRoot: document.getElementById("phone"),
      compare: compare, forecastRows: lunch ? [] : forecastRows, tillSpareAt: LancarRules.TILL_SPARE_AT, askForecast: askForecast, forecastBrake: forecastBrake
    });

    LancarJourney.mount(dash.slot("journey"), { bus: bus });
    LancarHeat.mount(dash.slot("heat"), { bus: bus });
    LancarDoor.mount(document.getElementById("doorstrip"), { bus: bus });
    if (window.LancarNet) LancarNet.mount(dash.slot("net"), { bus: bus, link: link });
    if (window.LancarProof) {
      LancarProof.mount(dash.slot("proof"), { beforeAfter: data.beforeAfter, energyDay: data.energyDay, forecast: data.forecast, runs: window.LancarRuns });
    }
    var energy = LancarEnergyUi.mount(dash.slot("energy"), { bus: bus, meterBus: shopBus, sim: sim, forecastRows: forecastRows });
    LancarPlan.mount(dash.slot("plan"), hasForecast ? {
      forecast: data.forecast, roster: data.roster, report: data.report,
      onApprove: function (approved) {
        // In the demo an approved part-timer joins the floor straight away.
        var needsHelp = (approved.rows || []).some(function (r) { return r.part_timers > 0; });
        // The shop without Lancar gets the same extra hand, so the two columns stay the same crew.
        if (needsHelp && sim.addCrew(PART_TIMER)) { shadow.addCrew(PART_TIMER); crew.push(PART_TIMER); }
        if (approved.scenario === "mall_event") sim.scenario("mall_event");
      }
    } : null);

    // The door screen in its own window listens on this channel.
    var feed = "BroadcastChannel" in window ? new BroadcastChannel("lancar-feed") : null;
    if (feed) {
      bus.subscribe("zone-state", function (msg) { feed.postMessage({ type: "zone-state", msg: msg }); });
      bus.subscribe("feed-health", function (h) { feed.postMessage({ type: "feed-health", msg: h }); });
    }

    var clockEl = document.getElementById("clock");
    var rateEl = document.getElementById("rate");
    document.getElementById("seed").textContent = "morning " + seed;

    // While an alert is waiting for a person, the shop runs at real speed, so the seconds a real
    // phone takes to answer are the same seconds the simulated customers wait.
    var alertsOpen = 0;
    var paceEl = document.getElementById("pace");
    bus.subscribe("alerts-open", function (n) { alertsOpen = n; paceEl.hidden = n === 0; });

    // Everything that depends on the clock hangs off this one step, so a run is the same every
    // time: the dashboard's timers and the guided run count simulated seconds, not frames.
    var simNow = startS, tour = null;
    function stepOnce() {
      sim.step();
      simNow += STEP_S;
      dash.tick(simNow);
      if (tour) tour.step(simNow);
    }

    // The shop opens at the start time; the visitor walks in a little later, so the floor is not empty
    // and the first alert is seconds away, not a minute. Stops early if an alert is already waiting.
    var warm = query(/[?&]warm=(\d{1,3})\b/);
    var warmMin = warm !== null ? parseInt(warm, 10) : plan.warm != null ? plan.warm : WARM_MIN;
    var warmSteps = Math.min(warmMin, 120) * STEPS_PER_REAL_SECOND;
    for (var w = 0; w < warmSteps && alertsOpen === 0; w++) stepOnce();

    // ?manual=1 starts the page with its clock stopped, for checks and recordings (see LancarApp.tick).
    var speed = 1, lastMs = performance.now(), credit = 0, manual = query(/[?&]manual=(1)\b/) === "1";
    // Moves the shop on by dt real seconds at the current pace.
    var moved = 0; // real seconds the shop moved on by since the last drawing, for the walking figures
    function advanceBy(dt) {
      if (speed <= 0) return;
      moved += dt * Math.min(Math.max(Math.sqrt(speed), 1), 2);
      credit += dt * (alertsOpen > 0 ? REAL_TIME_STEPS : STEPS_PER_REAL_SECOND * speed);
      var steps = Math.min(Math.floor(credit), 400);
      credit -= steps;
      for (var i = 0; i < steps; i++) {
        stepOnce();
        // An alert went out during this batch: stop here and carry on at real speed.
        if (alertsOpen > 0 && steps > 1) { credit = 0; break; }
      }
    }
    function advance() {
      var nowMs = performance.now();
      var dt = Math.min((nowMs - lastMs) / 1000, 1.5);
      lastMs = nowMs;
      if (!manual) advanceBy(dt);
    }
    // A hidden tab gets no animation frames, but the shop must keep running while the crew page or
    // the door screen is in front, so a timer takes over then.
    window.setInterval(function () { if (document.hidden) advance(); }, 250);
    function frame() {
      advance();
      var st = sim.state();
      floor.draw(st, moved);
      moved = 0;
      clockEl.textContent = st.t.slice(11, 19);
      rateEl.textContent = st.scenarios.length
        ? "arrivals x" + st.rate_multiplier.toFixed(1) + " (" + st.scenarios.map(function (s) { return s.name.replace("_", " "); }).join(", ") + ")"
        : lunch ? "arrivals: hand-made lunch curve" : "arrivals as forecast";
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    var speedButtons = document.querySelectorAll("[data-speed]");
    function setSpeed(value) {
      speed = value;
      speedButtons.forEach(function (b) { b.classList.toggle("active", parseFloat(b.getAttribute("data-speed")) === value); });
    }
    speedButtons.forEach(function (b) {
      b.addEventListener("click", function () { setSpeed(parseFloat(b.getAttribute("data-speed"))); });
    });
    setSpeed(1);

    function flash(b) {
      b.classList.add("flash");
      window.setTimeout(function () { b.classList.remove("flash"); }, 400);
    }
    document.querySelectorAll("[data-scenario]").forEach(function (b) {
      b.addEventListener("click", function () { sim.scenario(b.getAttribute("data-scenario")); flash(b); });
    });

    // The two things that go wrong with the data: the link drops, or a sensor is blocked.
    function cutFeed(seconds) { if (link) link.cut(simNow + (seconds || CUT_S)); }
    function cover(zone, on) {
      if (on && !covered[zone] && lastZones[zone]) {
        covered[zone] = lastZones[zone];
        bus.publish("sensor-health", { zone: zone, ok: false, t: sim.state().t });
      } else if (!on && covered[zone]) {
        covered[zone] = null;
        bus.publish("sensor-health", { zone: zone, ok: true, t: sim.state().t });
      }
      return !!covered[zone];
    }
    document.querySelectorAll("[data-fault]").forEach(function (b) {
      b.addEventListener("click", function () {
        if (b.getAttribute("data-fault") === "link") { cutFeed(); flash(b); return; }
        var on = cover(COVER_ZONE, !covered[COVER_ZONE]);
        b.classList.toggle("active", on);
        b.textContent = on ? "Unblock the camera" : "Block a camera";
      });
    });

    // Time of day: reload at another start time, keeping the other settings.
    document.querySelectorAll("[data-start]").forEach(function (a) {
      var want = a.getAttribute("data-start"), wantLunch = a.getAttribute("data-curve") === "lunch", u = new URL(window.location.href);
      u.searchParams.delete("tour");
      u.searchParams.set("start", want);
      if (wantLunch) u.searchParams.set("curve", "lunch"); else u.searchParams.delete("curve");
      if (a.hasAttribute("data-warm")) u.searchParams.set("warm", a.getAttribute("data-warm")); else u.searchParams.delete("warm");
      a.href = u.toString();
      var now = ("0" + Math.floor(startS / 3600)).slice(-2) + ":" + ("0" + Math.floor(startS % 3600 / 60)).slice(-2);
      a.classList.toggle("active", !tourOn && want === now && wantLunch === lunch);
    });

    // The guided run always loads the same shop, so it is also the reset: press it again to start over.
    var play = document.getElementById("play");
    if (play) play.href = "?tour=1" + (topic ? "&topic=" + topic : "");
    if (window.LancarTour) {
      tour = LancarTour.create({
        root: document.getElementById("tour"), sim: sim, dash: dash, bus: bus,
        setSpeed: setSpeed, cutFeed: cutFeed, cover: cover, compare: compare, now: function () { return simNow; }
      });
      if (tourOn) tour.start(simNow);
    }

    window.LancarApp = {
      bus: bus, sim: sim, shadow: shadow, dash: dash, energy: energy, link: link, seed: seed, data: data, tour: tour,
      setSpeed: setSpeed, cutFeed: cutFeed, cover: cover, now: function () { return simNow; },
      // For checks and recordings: stop following the wall clock, then move the page on by hand.
      // tick(dt) takes the same path a frame takes, so a recorded run is paced like a live one.
      manual: function (on) { manual = !!on; },
      tick: function (dt) { advanceBy(dt); },
      pace: function () { return { speed: speed, alerts_open: alertsOpen }; }
    };
  }

  function boot() { loadData().then(init); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
