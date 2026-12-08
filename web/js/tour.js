/* LancarTour: the guided run. It always loads the same shop (PLAN) and plays a list of cues.
   A cue fires at a simulated time, or when something happens on the dashboard, never on a
   wall-clock timer, so the run is the same every time and on every machine. */
window.LancarTour = (function () {
  "use strict";

  // The shop the run always loads. `rush` is when the crowd arrives: after the floater's shift
  // starts at 08:20, so the shop has one spare pair of hands for Lancar to place.
  var PLAN = { seed: 40, start: "06:20", warm: 30, rush: "08:22" };
  var TAP_AFTER_S = 8;         // the run answers an alert after this many simulated seconds, phone linked or not
  var LIVE_EVERY_S = 2;        // a caption that quotes live numbers is rewritten this often

  function at(hhmm) { var p = hhmm.split(":"); return parseInt(p[0], 10) * 3600 + parseInt(p[1], 10) * 60 + (p[2] ? parseInt(p[2], 10) : 0); }
  function hhmm(s) { var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m; }
  function first(list, test) { for (var i = 0; i < list.length; i++) if (test(list[i])) return list[i]; return null; }
  function waiting(c) { return first(c.dash.records(), function (r) { return r.status === "waiting"; }); }
  // The captions speak only about alerts raised after the rush began, and each one about a
  // record it holds on to, so a caption can not quote an earlier alert's reason or result.
  function raisedInRush(c, not) {
    return first(c.dash.records(), function (r) { return c.rushS != null && r.sent_s >= c.rushS && r !== not && r.status === "waiting"; });
  }
  function place(a) { return a.type === "take_orders" ? "the queue" : LancarRules.zoneName(a.zone); }
  function reason(a) { return a.why + ". " + (a.who_why || ""); }

  /* A cue: { at | after | when (+ by), speed, tab, focus, title, say, live, run, end, optional }.
     live: the caption quotes numbers that keep moving, so it is rewritten while it is up.
     at: simulated clock time. after: simulated seconds since the cue before it fired.
     when(c): fires as soon as it returns true, or `by` seconds after the cue before it, so a run
     can not wait for ever on something that did not happen. An optional cue that runs out of
     time is skipped without a caption. title and say may be functions of the run so far.
     speed 1 is one simulated minute a second. */
  var CUES = [
    {
      at: "06:50", speed: 1, tab: "live", focus: "#row-seat_b",
      title: "06:50. Nobody has sat in Seating B yet",
      say: function (c) {
        return "Lancar closed the zone" + (c.seen.closed != null ? " at " + hhmm(c.seen.closed) : "") +
          " and turned its air-conditioning down. The table under the board shows the kWh beside the same morning with all units on.";
      }
    },
    {
      when: function (c) { return !!c.seen.reopen; }, by: 20 * 60, focus: "#row-seat_b",
      title: function (c) {
        var n = c.seen.reopen && /^(\d+) orders forecast for (\d\d:\d\d)/.exec(c.seen.reopen.reason || "");
        return n ? "07:00. The forecast says " + n[1] + " orders in the " + n[2] + " hour" : "07:00. The forecast expects a rush at 08:00";
      },
      say: "Above " + LancarPlan.RUSH + " an hour counts as a rush. Lancar reopens Seating B now, so the zone is cool before the first customer sits there."
    },
    {
      after: 6 * 60, speed: 14, focus: "#row-stations",
      title: "Ben, the floater, clocks in at 08:20",
      say: "Until then Aina is on the till, Chong and Dina are on the bar, and nobody is spare."
    },
    {
      at: PLAN.rush, speed: 0.75, focus: "#floor",
      title: PLAN.rush + ". Two delayed trains reach the station next door",
      say: function (c) { return "Customers arrive at " + c.sim.state().rate_multiplier.toFixed(1) + " times the usual pace. No forecast could know. Arrivals, on the board, shows it from the counts."; },
      run: function (c) { c.rushS = c.now(); c.sim.scenario("rush"); }
    },
    {
      when: function (c) { c.hero = c.hero || raisedInRush(c); return !!c.hero; }, by: 20 * 60, speed: 0.5, focus: "#phone",
      title: function (c) { return c.hero ? hhmm(c.hero.sent_s) + ". Lancar sends " + c.hero.alert.to + " to " + place(c.hero.alert) : "The shop keeps up by itself"; },
      say: function (c) { return c.hero ? reason(c.hero.alert) : "No zone came close to costing a customer, so Lancar sent nobody."; }
    },
    {
      when: function (c) {
        if (!c.hero || c.hero.status !== "on_it" || c.now() - c.hero.ack_s < 150) return false;
        var x = c.compare();
        return x.base.queue_now - x.live.queue_now >= 4 || x.base.lost > x.live.lost;
      },
      by: 8 * 60, focus: ".sofar", live: true,
      title: "The same morning without Lancar",
      say: function (c) {
        var x = c.compare();
        return "In the queue now: " + x.live.queue_now + " with Lancar, " + x.base.queue_now + " without. " +
          (x.base.lost > x.live.lost ? "Customers lost so far: " + x.live.lost + " against " + x.base.lost + "." : "In this simulation, newcomers walk past once 14 people are queueing.");
      }
    },
    {
      optional: true, when: function (c) { c.second = c.second || raisedInRush(c, c.hero); return !!c.second; }, by: 9 * 60, focus: "#phone",
      title: function (c) { return hhmm(c.second.sent_s) + ". Next, " + c.second.alert.to + " to " + place(c.second.alert); },
      say: function (c) { return reason(c.second.alert); }
    },
    { optional: true, when: function (c) { return !!c.second && c.second.status === "on_it"; }, by: 60, speed: 1 },
    {
      optional: true, when: function (c) { return !!(c.second && c.second.outcome); }, by: 9 * 60, speed: 0.1, focus: ".did",
      title: "Each alert gets a result from the counts",
      say: function (c) { return place(c.second.alert) + ": " + c.second.outcome + ". Lancar reads it from the same counts that raised the alert."; }
    },
    {
      after: 30, speed: 0.15, focus: ".board",
      title: "The feed from the shop cuts out",
      say: "After 30 seconds with no count, Lancar holds its alerts and keeps the last numbers on screen, with each zone marked unknown. The door screen stops sending customers to tables.",
      run: function (c) { c.cutFeed(75); }
    },
    {
      when: function (c) { return c.seen.lost && c.dash.feed() === "fresh"; }, by: 150, speed: 0.5, focus: ".board",
      title: "The feed is back",
      say: "Counts are 2 seconds old again. The 5G link is simulated in this demo. The case for it is a link that belongs to the shop, where mall Wi-Fi is shared with shoppers."
    },
    {
      after: 150, speed: 1, tab: "proof", focus: null, end: true,
      title: "30 mornings, and what got worse",
      say: function (c) {
        var x = c.compare();
        return (x.base.lost > x.live.lost ? "This morning the shop lost " + x.live.lost + " customers with Lancar and " + x.base.lost + " without. " : "") +
          "Results holds 30 simulated mornings like it. Press Replay there to run them in this browser, or go back to Now and press the buttons under the shop.";
      }
    }
  ];

  function create(opts) {
    var root = opts.root, cues = CUES, i = 0, running = false, firedAt = 0, focused = null, shown = null, shownAt = 0;
    var c = {
      sim: opts.sim, dash: opts.dash, bus: opts.bus, setSpeed: opts.setSpeed, cutFeed: opts.cutFeed, cover: opts.cover,
      compare: opts.compare, now: opts.now, seen: {}, rushS: null, hero: null, second: null
    };
    var els = {};
    if (root) {
      root.innerHTML = '<div class="tour-step" data-t="n"></div><div class="tour-text"><b data-t="title"></b><span data-t="say"></span></div>' +
        '<button type="button" class="btn tour-stop" data-t="stop">Stop the guided run</button>';
      root.querySelectorAll("[data-t]").forEach(function (n) { els[n.getAttribute("data-t")] = n; });
      els.stop.addEventListener("click", stop);
    }

    opts.bus.subscribe("energy-action", function (a) {
      if (!a) return;
      if (a.action === "reopen") c.seen.reopen = a;
      if (a.action === "close" && c.seen.closed == null) c.seen.closed = c.now();
    });
    opts.bus.subscribe("feed-health", function (h) { if (h && h.feed === "lost") c.seen.lost = true; });

    function focus(sel) {
      if (focused) focused.classList.remove("tour-focus");
      focused = sel ? document.querySelector(sel) : null;
      if (focused) {
        focused.classList.add("tour-focus");
        // On a short laptop screen the part a caption points at can be below the fold.
        if (focused.scrollIntoView) focused.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }
    }

    function captions() { return cues.filter(function (q) { return q.title; }); }

    function text(x) { return typeof x === "function" ? x(c) : x; }

    function fire(cue, nowS) {
      if (cue.optional && !cue.when(c)) return; // it did not happen on this run: no caption for it
      firedAt = nowS;
      if (cue.speed != null) opts.setSpeed(cue.speed);
      if (cue.tab) opts.dash.showTab(cue.tab);
      if (cue.run) cue.run(c);
      if (cue.title && root) {
        var all = captions();
        els.n.textContent = (all.indexOf(cue) + 1) + " / " + all.length;
        els.title.textContent = text(cue.title);
        els.say.textContent = text(cue.say);
        shown = cue; shownAt = nowS;
        focus(cue.focus);
        // A cue that changes tab and points at nothing brings the top of the tab back under the caption.
        var tabs = cue.tab && !cue.focus ? document.querySelector(".tabs") : null;
        if (tabs && tabs.scrollIntoView) tabs.scrollIntoView({ block: "start", behavior: "smooth" });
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
    // alert in the run is answered at the same moment every time. A linked phone still gets the alert,
    // and a tap on it inside those seconds is the answer the log shows.
    function tapWaiting() {
      var r = waiting(c);
      if (r && c.now() - r.sent_s >= TAP_AFTER_S) c.dash.tapOnIt("demo");
    }

    function refreshLive(nowS) {
      if (!shown || !shown.live || !root || nowS - shownAt < LIVE_EVERY_S) return;
      shownAt = nowS;
      var say = text(shown.say);
      if (els.say.textContent !== say) els.say.textContent = say;
    }

    // Called once for every simulated step.
    function step(nowS) {
      if (!running) return;
      tapWaiting();
      while (running && i < cues.length && due(cues[i], nowS)) fire(cues[i++], nowS);
      if (running) refreshLive(nowS);
    }

    function start(nowS) {
      i = 0; running = true; firedAt = nowS; shown = null;
      if (c.dash.holdAuto) c.dash.holdAuto(true);
      if (root) root.hidden = false;
      document.body.classList.add("touring");
      step(nowS);
    }

    function finish() {
      running = false;
      if (c.dash.holdAuto) c.dash.holdAuto(false);
      if (root) { els.stop.textContent = "Close"; }
    }

    function stop() {
      running = false;
      if (c.dash.holdAuto) c.dash.holdAuto(false);
      focus(null);
      opts.setSpeed(1);
      if (root) root.hidden = true;
      document.body.classList.remove("touring");
    }

    return { start: start, stop: stop, step: step, running: function () { return running; }, index: function () { return i; } };
  }

  return { create: create, PLAN: PLAN, CUES: CUES };
})();
