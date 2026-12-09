/* The guided run on this page. The run itself (web/js/tour.js) is shared with the first page. This
   file picks the morning, and sets what a caption says, what it points at and how fast the quiet
   stretches play. The shop on this page also takes app orders, so its numbers are its own. The
   last cue stops the clock, so the numbers under the shop stay the ones the caption quotes. */
(function () {
  "use strict";
  var tour = window.LancarTour, cues = tour && tour.CUES;
  if (!cues || cues.length !== 12) return;
  tour.PLAN.seed = 53;

  function hhmm(s) { var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return (h < 10 ? "0" : "") + h + ":" + (m < 10 ? "0" : "") + m; }
  function place(a) { return a.type === "take_orders" ? "the queue" : window.LancarRules.zoneName(a.zone); }
  function set(i, o) { for (var k in o) cues[i][k] = o[k]; }
  // Add a step to a cue without replacing what the shared run already does there.
  function also(i, step) { var was = cues[i].run; cues[i].run = function (c) { if (was) was(c); step(c); }; }
  function camera(id) { var v = window.LancarCamView; if (!v) return; if (id) v.show(id); else v.close(); }
  function reason(a) { return a.why + ". " + (a.who_why || ""); }
  // People holding a drink with nowhere to sit, in this shop and in the one without Lancar.
  function standing(shop) { return shop.state().pickup.filter(function (p) { return p.seat_wait; }).length; }

  set(0, { speed: 2, tab: null, focus: "#nx-twin",
    title: "06:50. Nobody is sitting in Seating B",
    say: "So Lancar has closed it. Air-conditioning up to 26 °C, lights dimmed. Nothing is switched off." });
  set(1, { speed: 1.5, focus: "#nx-twin",
    say: "That is a rush. Seating B reopens now, so it is cool before the first customer sits down." });
  set(2, { focus: "#nx-twin",
    say: "Until then nobody is spare: Aina is on the till, Chong and Dina are on the bar." });
  set(3, { focus: "#nx-twin",
    say: function (c) { return "Customers arrive at " + c.sim.state().rate_multiplier.toFixed(1) + " times the usual pace. No forecast could know. One order in three comes in on the app, straight to the bar."; } });
  also(3, function () { camera(3); });   // the pick-up camera's own picture, while the bar fills
  also(4, function () { camera(0); });   // out of the way: the alert plays out on the floor
  set(4, { focus: "#nx-watch",
    title: function (c) {
      if (!c.hero) return "The shop keeps up by itself";
      var a = c.hero.alert;
      return hhmm(c.hero.sent_s) + (a.pause_counter ? ". The counter pauses. " + a.to + " clears " + place(a) : ". Lancar sends " + a.to + " to " + place(a));
    },
    say: function (c) { return c.hero ? reason(c.hero.alert) : "No zone came close to costing a customer, so Lancar sent nobody."; } });
  set(5, { focus: "#nx-score", speed: 1,
    when: function (c) {
      if (!c.hero || c.hero.status !== "on_it" || c.now() - c.hero.ack_s < 150) return false;
      var x = c.compare(), app = window.LancarApp;
      return x.base.lost > x.live.lost || standing(app.shadow) - standing(app.sim) >= 3;
    },
    say: function (c) {
      var x = c.compare(), app = window.LancarApp;
      if (!c.stood) c.stood = { at: hhmm(c.now()), live: standing(app.sim), base: standing(app.shadow) };   // the moment the caption came up
      return "At " + c.stood.at + ", holding a drink with no seat: " + c.stood.live + " with Lancar, " + c.stood.base + " without. " +
        (x.base.lost > x.live.lost ? "Customers lost so far: " + x.live.lost + " against " + x.base.lost + "." : "In this simulation a customer gives up after 8 minutes standing.");
    } });
  // The second alert gets its caption once it is answered, so the caption names who actually went.
  set(7, { speed: 0.4 });   // long enough to read who went before the result comes in
  set(6, { focus: "#nx-watch", by: 11 * 60, speed: 0.4,
    when: function (c) {
      if (!c.second) {
        var recs = c.dash.records();
        for (var i = 0; i < recs.length && !c.second; i++) if (c.rushS != null && recs[i].sent_s >= c.rushS && recs[i] !== c.hero && recs[i].status === "waiting") c.second = recs[i];
      }
      return !!c.second && c.second.status === "on_it";
    },
    title: function (c) { var r = c.second; return hhmm(r.sent_s) + ". Next, " + (r.dispatched_to || r.alert.to) + " to " + place(r.alert); },
    say: function (c) {
      var r = c.second, a = r.alert;
      if (!r.dispatched_to || r.dispatched_to === a.to) return reason(a);
      var busy = c.sim.state().crew.filter(function (p) { return p.name === a.to && p.task === "clear_tables"; }).length;
      return a.why + ". " + a.to + (busy ? " is already clearing tables" : " is busy") + ", so " + r.dispatched_to + " takes it.";
    } });
  set(8, { focus: ".nx-dev-phone",
    title: "Every alert gets a measured result",
    say: function (c) { return place(c.second.alert) + ": " + c.second.outcome + ". The owner sees it without asking."; } });
  set(9, { focus: "#nx-twin",
    say: "After 30 seconds with no count, Lancar holds its alerts and the heat goes grey. The door sign stops sending customers to tables." });
  set(10, { focus: "#nx-twin",
    say: "Counts are 2 seconds old again. In a real shop this is camera video over 5G to AI at the network edge. Here the link is simulated." });
  set(11, { speed: 0, tab: null, focus: "#nx-score",
    say: function (c) {
      var x = c.compare(), d = x.live.wait_min_avg - x.base.wait_min_avg;
      return "One simulated morning. " + (d >= 0.1 ? "The price: " + d.toFixed(1) + " minutes longer to order, while the counter paused. " : "") + "Thirty more mornings are under More, in Results.";
    } });
})();
