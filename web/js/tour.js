/* LancarTour: the guided run. It always loads the same shop (PLAN) and plays a list of cues.
   A cue fires at a simulated time, or when something happens on the dashboard, never on a
   wall-clock timer, so the run is the same every time and on every machine. */
window.LancarTour = (function () {
  "use strict";

  var PLAN = { seed: 7, start: "06:20", warm: 20 };
  var TAP_AFTER_S = 8;         // the run answers an alert after this many simulated seconds
  var TAP_WITH_PHONE_S = 20;   // with a real phone linked, the person holding it gets this long first

  function at(hhmm) { var p = hhmm.split(":"); return parseInt(p[0], 10) * 3600 + parseInt(p[1], 10) * 60 + (p[2] ? parseInt(p[2], 10) : 0); }
  function last(list) { return list[list.length - 1]; }

  /* A cue: { at | after | when (+ by), speed, tab, focus, title, say, run }.
     at: simulated clock time. after: simulated seconds since the cue before it fired.
     when(c): fires as soon as it returns true, or at `by` seconds after the cue before it, so a
     run never waits for ever on something that did not happen. */
  var CUES = [
    {
      at: "06:40", speed: 0.5, tab: "live", focus: "#floor",
      title: "06:40. A mall café, twenty minutes after opening",
      say: "Eleven tables, four crew. The left half is the shop, simulated. The right half is Lancar. All it receives is four zone counts every 2 seconds. No picture leaves the shop."
    },
    {
      after: 180, speed: 3, focus: "#row-seat_b",
      title: "Nobody is sitting in Seating B",
      say: "It has been empty since opening, so Lancar closed it and turned its air-conditioning down. The table below counts the kWh against the same shift with every unit left on."
    },
    {
      when: function (c) { return c.seen.reopen; }, by: 25 * 60, speed: 1, focus: "#row-seat_b",
      title: "07:00. The forecast says a rush at 08:00",
      say: "45 orders are forecast for 08:00, and 35 counts as a rush. Lancar reopens Seating B an hour early so it is cool when people sit down."
    },
    { after: 300, speed: 10 },
    {
      at: "08:05", speed: 1, focus: "#floor",
      title: "08:05. A lecture next door ends",
      say: "Arrivals jump to two and a half times the forecast. Every crew member is on the till or the bar.",
      run: function (c) { c.sim.scenario("rush"); }
    },
    {
      when: function (c) { return c.dash.records().some(function (r) { return r.status === "waiting"; }); }, by: 30 * 60, focus: "#phone",
      title: "Lancar picks one person and tells them why",
      say: function (c) {
        var r = last(c.dash.records());
        return r ? r.alert.to + " gets it on the phone: " + r.alert.why + ". " + (r.alert.who_why || "") : "";
      }
    },
    {
      when: function (c) { var r = last(c.dash.records()); return !!(r && r.outcome); }, by: 10 * 60, speed: 1, focus: ".log",
      title: "The result is measured, not assumed",
      say: function (c) {
        var r = last(c.dash.records());
        return r && r.outcome ? "From the same counts: " + r.outcome + ". The table above compares the whole shift with the same shift without Lancar." : "The log keeps what was sent, who answered and what changed.";
      }
    },
    {
      after: 120, speed: 0.15, focus: ".board",
      title: "Now the link to the shop drops",
      say: "After 30 seconds without a reading Lancar marks every zone unknown, keeps the last counts on screen and sends no alert on old data. The door screen stops pointing customers at tables.",
      run: function (c) { c.cutFeed(75); }
    },
    {
      when: function (c) { return c.seen.lost && c.dash.feed() === "fresh"; }, by: 150, speed: 1, focus: ".board",
      title: "The link is back",
      say: "Readings are 2 seconds old again. This is the part 5G is for: a small, steady message every 2 seconds on the shop's own lane, not on the mall's shared Wi-Fi."
    },
    {
      after: 360, speed: 1, tab: "proof", focus: null, end: true,
      title: "That was one morning. Here are thirty",
      say: "The same rush replayed 30 times with and without Lancar. Press Replay to run them in this browser, or go back to Now and try the buttons under the shop."
    }
  ];

  function create(opts) {
    var root = opts.root, cues = CUES, i = 0, running = false, firedAt = 0, focused = null;
    var c = {
      sim: opts.sim, dash: opts.dash, bus: opts.bus, setSpeed: opts.setSpeed, cutFeed: opts.cutFeed, cover: opts.cover,
      now: opts.now, seen: {}
    };
    var els = {};
    if (root) {
      root.innerHTML = '<div class="tour-step" data-t="n"></div><div class="tour-text"><b data-t="title"></b><span data-t="say"></span></div>' +
        '<button type="button" class="btn tour-stop" data-t="stop">Stop the guided run</button>';
      root.querySelectorAll("[data-t]").forEach(function (n) { els[n.getAttribute("data-t")] = n; });
      els.stop.addEventListener("click", stop);
    }

    opts.bus.subscribe("energy-action", function (a) { if (a && a.action === "reopen") c.seen.reopen = true; });
    opts.bus.subscribe("feed-health", function (h) { if (h && h.feed === "lost") c.seen.lost = true; });

    function focus(sel) {
      if (focused) focused.classList.remove("tour-focus");
      focused = sel ? document.querySelector(sel) : null;
      if (focused) focused.classList.add("tour-focus");
    }

    function captions() { return cues.filter(function (q) { return q.title; }); }

    function fire(cue, nowS) {
      firedAt = nowS;
      if (cue.speed != null) opts.setSpeed(cue.speed);
      if (cue.tab) opts.dash.showTab(cue.tab);
      if (cue.run) cue.run(c);
      if (cue.title && root) {
        var all = captions();
        els.n.textContent = (all.indexOf(cue) + 1) + " / " + all.length;
        els.title.textContent = cue.title;
        els.say.textContent = typeof cue.say === "function" ? cue.say(c) : cue.say;
        focus(cue.focus);
      }
      if (cue.end) finish();
    }

    function due(cue, nowS) {
      if (cue.at) return nowS >= at(cue.at);
      if (cue.after != null) return nowS >= firedAt + cue.after;
      var limit = cue.wait ? cue.wait(c) : cue.by;
      return cue.when(c) || nowS >= firedAt + limit;
    }

    // The guided run taps "On it" for the visitor, a few seconds after each alert appears, so every
    // alert in the run is answered the same way every time. A linked phone gets longer to answer first.
    function tapWaiting() {
      var waiting = c.dash.records().filter(function (r) { return r.status === "waiting"; });
      if (!waiting.length) return;
      var limit = c.dash.hasPhone() ? TAP_WITH_PHONE_S : TAP_AFTER_S;
      if (c.now() - waiting[0].sent_s >= limit) c.dash.tapOnIt("demo");
    }

    // Called once for every simulated step.
    function step(nowS) {
      if (!running) return;
      tapWaiting();
      while (running && i < cues.length && due(cues[i], nowS)) fire(cues[i++], nowS);
    }

    function start(nowS) {
      i = 0; running = true; firedAt = nowS;
      if (root) root.hidden = false;
      document.body.classList.add("touring");
      step(nowS);
    }

    function finish() {
      running = false;
      if (root) { els.stop.textContent = "Close"; }
    }

    function stop() {
      running = false;
      focus(null);
      opts.setSpeed(1);
      if (root) root.hidden = true;
      document.body.classList.remove("touring");
    }

    return { start: start, stop: stop, step: step, running: function () { return running; }, index: function () { return i; } };
  }

  return { create: create, PLAN: PLAN, CUES: CUES };
})();
