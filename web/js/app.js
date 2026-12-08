/* Wires the simulation, the floor drawing, the dashboard and its panels together.
   window.LancarApp exposes the running pieces for checks and for the other panels. */
(function () {
  "use strict";

  var STEPS_PER_REAL_SECOND = 30; // speed 1x: one real second is one simulated minute (30 steps)
  var REAL_TIME_STEPS = 0.5;      // one simulated second per real second (a step is 2 simulated seconds)
  var STEP_S = 2;                 // simulated seconds between two zone-state messages
  var DEMO_DATE = "2026-12-09";
  var WARM_MIN = 20;              // the visitor joins a shop that has already been open this long
  var PART_TIMER = { name: "Faiz", role: "floater", from_s: 0 };

  function query(re) { var m = re.exec(window.location.search); return m ? m[1] : null; }

  function init(data) {
    var seed = parseInt(query(/[?&]seed=(\d+)/) || "7", 10);
    var topic = query(/[?&]topic=([A-Za-z0-9_-]{8,64})/); // the team's own phone, never in the repo
    var start = /^(\d{1,2}):(\d{2})$/.exec(decodeURIComponent(query(/[?&]start=([0-9:%A]+)/) || ""));
    var lunch = query(/[?&]curve=(lunch)\b/) === "lunch"; // a hand-made midday peak instead of the forecast
    var startS = start ? parseInt(start[1], 10) * 3600 + parseInt(start[2], 10) * 60 : lunch ? 11.5 * 3600 : LancarSim.DEFAULT_START_S;

    // Arrivals come from the forecast: the same hourly numbers the Plan-ahead tab shows.
    var forecastRows = data ? LancarPlan.rowsFor(data.forecast, DEMO_DATE, "base") : [];
    var rateCurve = lunch ? LancarSim.lunchRateCurve() : forecastRows.length ? forecastRows : undefined;

    // Two buses: what leaves the shop, and what Lancar receives. The link between them stands in
    // for the network; by default it passes everything straight through.
    var shopBus = LancarBus.create();
    var bus = LancarBus.create();
    var link = window.LancarLink ? LancarLink.create({ seed: seed, deliver: function (msg) { bus.publish("zone-state", msg); } }) : null;
    if (link) link.set(LancarLink.PRESETS.lane);
    shopBus.subscribe("zone-state", function (msg) {
      if (!link) { bus.publish("zone-state", msg); return; }
      var nowS = LancarRules.seconds(msg.t);
      link.send(msg, nowS);
      link.tick(nowS + STEP_S - 0.001); // whatever arrives before the next message is on time for it
    });

    var crew = LancarSim.defaultCrew(startS);
    var sim = LancarSim.create({ seed: seed, bus: shopBus, crew: crew, startS: startS, rateCurve: rateCurve });
    var floor = LancarDash.createFloor(document.getElementById("floor"));
    var dash = LancarDash.create({ bus: bus, sim: sim, crew: crew, topic: topic, root: document.getElementById("dashboard") });

    LancarJourney.mount(dash.slot("journey"), { bus: bus });
    LancarHeat.mount(dash.slot("heat"), { bus: bus });
    LancarDoor.mount(dash.slot("door"), { bus: bus });
    if (window.LancarNet) LancarNet.mount(dash.slot("net"), { bus: bus, link: link });
    var energy = LancarEnergyUi.mount(dash.slot("energy"), { bus: bus, meterBus: shopBus, sim: sim, forecastRows: forecastRows });
    LancarPlan.mount(dash.slot("plan"), data ? {
      forecast: data.forecast, roster: data.roster, report: data.report,
      onApprove: function (approved) {
        // In the demo an approved part-timer joins the floor straight away.
        var needsHelp = (approved.rows || []).some(function (r) { return r.part_timers > 0; });
        if (needsHelp && sim.addCrew(PART_TIMER)) crew.push(PART_TIMER);
        if (approved.scenario === "mall_event") sim.scenario("mall_event");
      }
    } : null);

    // The door screen in its own window listens on this channel.
    var feed = "BroadcastChannel" in window ? new BroadcastChannel("lancar-feed") : null;
    if (feed) bus.subscribe("zone-state", function (msg) { feed.postMessage({ type: "zone-state", msg: msg }); });

    window.LancarApp = { bus: bus, sim: sim, dash: dash, energy: energy, link: link, seed: seed, data: data };

    var clockEl = document.getElementById("clock");
    var rateEl = document.getElementById("rate");
    document.getElementById("seed").textContent = "seed " + seed;

    // While an alert is waiting for a person, the shop runs at real speed, so the seconds a real
    // phone takes to answer are the same seconds the simulated customers wait.
    var alertsOpen = 0;
    var paceEl = document.getElementById("pace");
    bus.subscribe("alerts-open", function (n) { alertsOpen = n; paceEl.hidden = n === 0; });

    // The shop opens at the start time; the visitor walks in a little later, so the floor is not empty
    // and the first alert is seconds away, not a minute. Stops early if an alert is already waiting.
    var warm = query(/[?&]warm=(\d{1,3})\b/);
    var warmSteps = Math.min(warm === null ? WARM_MIN : parseInt(warm, 10), 120) * STEPS_PER_REAL_SECOND;
    for (var w = 0; w < warmSteps && alertsOpen === 0; w++) sim.step();

    var speed = 1, lastMs = performance.now(), credit = 0;
    function advance() {
      var nowMs = performance.now();
      var dt = Math.min((nowMs - lastMs) / 1000, 1.5);
      lastMs = nowMs;
      if (speed <= 0) return;
      credit += dt * (alertsOpen > 0 ? REAL_TIME_STEPS : STEPS_PER_REAL_SECOND * speed);
      var steps = Math.min(Math.floor(credit), 400);
      credit -= steps;
      for (var i = 0; i < steps; i++) sim.step();
    }
    // A hidden tab gets no animation frames, but the shop must keep running while the crew page or
    // the door screen is in front, so a timer takes over then.
    window.setInterval(function () { if (document.hidden) advance(); }, 250);
    function frame() {
      advance();
      var st = sim.state();
      floor.draw(st);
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
      speedButtons.forEach(function (b) { b.classList.toggle("active", parseInt(b.getAttribute("data-speed"), 10) === value); });
    }
    speedButtons.forEach(function (b) {
      b.addEventListener("click", function () { setSpeed(parseInt(b.getAttribute("data-speed"), 10)); });
    });
    setSpeed(1);

    document.querySelectorAll("[data-scenario]").forEach(function (b) {
      b.addEventListener("click", function () {
        sim.scenario(b.getAttribute("data-scenario"));
        b.classList.add("flash");
        window.setTimeout(function () { b.classList.remove("flash"); }, 400);
      });
    });

    // Time of day: reload at another start time, keeping the other settings.
    document.querySelectorAll("[data-start]").forEach(function (a) {
      var want = a.getAttribute("data-start"), wantLunch = a.getAttribute("data-curve") === "lunch", u = new URL(window.location.href);
      u.searchParams.set("start", want);
      if (wantLunch) u.searchParams.set("curve", "lunch"); else u.searchParams.delete("curve");
      if (a.hasAttribute("data-warm")) u.searchParams.set("warm", a.getAttribute("data-warm")); else u.searchParams.delete("warm");
      a.href = u.toString();
      var now = ("0" + Math.floor(startS / 3600)).slice(-2) + ":" + ("0" + Math.floor(startS % 3600 / 60)).slice(-2);
      a.classList.toggle("active", want === now && wantLunch === lunch);
    });
  }

  function boot() { LancarPlan.load("").then(init); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
