/* The guided run on this page. The run itself (web/js/tour.js) is shared with the first page and
   so is its timing: every cue still fires on the same simulated event, which is why both pages
   end on the same numbers. This file only changes what a caption says, what it points at and
   how fast the quiet stretches play. The last cue stops the clock, so the numbers under the shop
   stay the ones the caption quotes. */
(function () {
  "use strict";
  var cues = window.LancarTour && window.LancarTour.CUES;
  if (!cues || cues.length !== 12) return;

  function hhmm(s) { var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m; }
  function place(a) { return a.type === "take_orders" ? "the queue" : window.LancarRules.zoneName(a.zone); }
  function set(i, o) { for (var k in o) cues[i][k] = o[k]; }
  // Add a step to a cue without replacing what the shared run already does there.
  function also(i, step) { var was = cues[i].run; cues[i].run = function (c) { if (was) was(c); step(c); }; }
  function camera(id) { var v = window.LancarCamView; if (!v) return; if (id) v.show(id); else v.close(); }

  set(0, { speed: 2, tab: null, focus: "#nx-twin",
    title: "06:50. Nobody is sitting in Seating B",
    say: "So Lancar has closed it. Air-conditioning up to 26 °C, lights dimmed. Nothing is switched off." });
  set(1, { speed: 1.5, focus: "#nx-twin",
    say: "That is a rush. Seating B reopens now, so it is cool before the first customer sits down." });
  set(2, { focus: "#nx-twin",
    say: "Until then nobody is spare: Aina is on the till, Chong and Dina are on the bar." });
  set(3, { focus: "#nx-twin",
    say: function (c) { return "Customers arrive at " + c.sim.state().rate_multiplier.toFixed(1) + " times the usual pace. No forecast could know. Camera 4 counts the queue."; } });
  also(3, function () { camera(4); });   // the queue camera's own picture, while the queue builds
  also(5, function () { camera(0); camera(5); });   // outside the door: who came in, who walked on
  also(6, function () { camera(0); });
  also(10, function () { camera(5); });   // and again once the feed is back: its count is the customers lost
  set(4, { focus: "#nx-watch",
    say: function (c) { return c.hero ? c.hero.alert.why + ". " + c.hero.alert.to + " gets it on the wrist and takes the handheld till to the queue." : "No zone came close to costing a customer, so Lancar sent nobody."; } });
  set(5, { focus: "#nx-score",
    say: function (c) {
      var x = c.compare();
      return "In the queue now: " + x.live.queue_now + " with Lancar, " + x.base.queue_now + " without. " +
        (x.base.lost > x.live.lost ? "Customers lost so far: " + x.live.lost + " against " + x.base.lost + "." : "In this simulation, newcomers walk past once 14 people are queueing.");
    } });
  set(6, { focus: "#nx-watch", say: function (c) { return c.second.alert.why + "."; } });
  set(8, { focus: ".nx-dev-phone",
    title: "Every alert gets a measured result",
    say: function (c) { return place(c.second.alert) + ": " + c.second.outcome + ". The owner sees it without asking."; } });
  set(9, { focus: "#nx-twin",
    say: "After 30 seconds with no count, Lancar holds its alerts and the heat goes grey. The door sign stops sending customers to tables." });
  set(10, { focus: "#nx-twin",
    say: "Counts are 2 seconds old again. In a real shop this is camera video over 5G to AI at the network edge. Here the link is simulated." });
  set(11, { speed: 0, tab: null, focus: "#nx-score",
    say: "One simulated morning. Thirty more, and what got worse on them, are under More, in Results." });
})();
