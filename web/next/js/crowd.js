/* LancarCrowd: where every figure stands in this frame. Drawing only: it never touches the
   simulator, so the numbers are the same with it or without it.

   Three kinds of figure:
   - customers: one per customer the simulator holds, walking at a steady pace to the place the
     simulator has put them (queue, till, pick-up, table) and out through the door when they are done;
   - lost customers: one red figure for each customer the simulator counts as lost, at the moment it
     counts them. "walked on" came up to the end of the queue and did not join; "no seat" gave up
     standing with a drink;
   - passers-by: grey figures on the far side of the walkway. They are scenery. The simulator does not
     model them and nothing counts them.

   update(st, lost, dt) -> list of { x, y, kind, id, where, seated, ring, tag }.
   dt is the real time the page moved the shop on by, so a paused shop stands still. */
window.LancarCrowd = (function () {
  "use strict";

  var WALK = 140;             // plan units per second
  var CATCH_S = 1, HURRY = 2;            // a customer is never more than about this far behind the simulator
  var STROLL = [58, 92];      // passers-by are in no hurry
  var QUEUE_ROOM = 8;
  var TILL = [226, 506], HANDHELD = [206, 487];
  var WAY_OUT = [[46, 472], [46, 528], [74, 552]];   // along the wall, past the queue, out of the door
  var LANE = [589, 606];      // passers-by keep clear of the queue outside
  var LEFT = -34, RIGHT = 716;
  var LOOK_S = 0.9;           // how long someone looks at the queue before walking on
  var PASSER_EVERY_S = 2.6;
  var APART_S = 0.8;          // when several are lost at the same moment, they set off this far apart

  function qSlot(i) {
    if (i < QUEUE_ROOM) return [206 - i * 20, 506];
    var k = i - QUEUE_ROOM;
    return [92 + (k % 12) * 20, 566 + Math.floor(k / 12) * 18];
  }
  function pSlot(i) { return [318 + (i % 13) * 24, 446 - Math.floor(i / 13) * 20]; }

  function create(tablePos) {
    var S = {}, extras = [], first = true, lastNow = -1, seen = 0;
    var counted = { turned_away: 0, walkouts: 0 }, shown = { walked_on: 0, no_seat: 0 };
    var seed = 20261209, nextPasser = 0;
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }

    function reset() { S = {}; extras = []; first = true; shown = { walked_on: 0, no_seat: 0 }; nextPasser = 0; }

    function send(s, target, via) {
      if (s.tx === target[0] && s.ty === target[1]) return;
      s.tx = target[0]; s.ty = target[1];
      s.path = (via || []).concat([target]);
    }

    function walk(o, dt, keepUp) {
      if (o.wait > 0) { o.wait -= dt; return; }
      o.moved = true;
      var left = 0, px = o.x, py = o.y, i;
      for (i = 0; i < o.path.length; i++) { left += Math.hypot(o.path[i][0] - px, o.path[i][1] - py); px = o.path[i][0]; py = o.path[i][1]; }
      var go = (keepUp ? Math.min(Math.max(WALK, left / CATCH_S), WALK * HURRY) : o.v) * dt;
      while (go > 0 && o.path.length) {
        var p = o.path[0], d = Math.hypot(p[0] - o.x, p[1] - o.y);
        if (d <= go) { o.x = p[0]; o.y = p[1]; go -= d; o.path.shift(); if (p[2]) { o.wait = p[2]; break; } }
        else { o.x += (p[0] - o.x) / d * go; o.y += (p[1] - o.y) / d * go; go = 0; }
      }
    }

    function wayOut(from, seated) {
      var path = seated ? [[from[0] + 14, from[1]], [from[0] + 14, 322]] : [[Math.min(from[0], 262), 446]];
      path = path.concat(WAY_OUT);
      var y = LANE[0] + rnd() * (LANE[1] - LANE[0]);
      path.push(rnd() < 0.5 ? [LEFT, y] : [RIGHT, y]);
      return path;
    }

    function update(st, lost, dt) {
      if (st.now_s < lastNow) reset();
      lastNow = st.now_s;
      dt = Math.min(Math.max(dt || 0, 0), 0.12);
      seen++;

      // 1. where the simulator has each customer
      var want = {}, i;
      for (i = 0; i < st.queue.length; i++) want[st.queue[i].id] = { where: "queue", at: qSlot(i), outside: i >= QUEUE_ROOM };
      if (st.atTill) want[st.atTill.id] = { where: "till", at: TILL };
      if (st.order2) want[st.order2.id] = { where: "till", at: HANDHELD };
      for (i = 0; i < st.pickup.length; i++) want[st.pickup[i].id] = { where: "pickup", at: pSlot(i), ring: st.pickup[i].seat_wait, app: st.pickup[i].app };
      ["seat_a", "seat_b"].forEach(function (zone) {
        st.tables[zone].forEach(function (tb, n) {
          if (tb.state === "occupied" && tb.customer != null) want[tb.customer] = { where: "seat", zone: zone, at: [tablePos[zone][n][0] + 21, tablePos[zone][n][1]], app: tb.app };
        });
      });

      var id, s, w;
      for (id in want) {
        w = want[id]; s = S[id];
        if (s && w.app) s.app = true; // ordered on the app: stays marked once seated
        if (!s) {
          s = S[id] = { id: id, x: w.at[0], y: w.at[1], tx: w.at[0], ty: w.at[1], path: [], where: w.where, wait: 0, app: !!w.app };
          if (!first) {
            // a newcomer steps in from just outside the door
            if (w.where === "queue" && w.outside) { s.x = w.at[0] + 14; s.y = 598; s.tx = null; send(s, w.at); }
            else { s.x = 84 + rnd() * 22; s.y = 586; s.tx = null; send(s, w.at, w.where === "queue" ? [[90, 548], [w.at[0], 526]] : [[90, 548], [228, 452]]); }
          }
        } else if (s.where !== w.where) {
          if (w.where === "pickup") send(s, w.at, [[Math.min(s.x + 10, 228), 452]]);
          else if (w.where === "seat") send(s, w.at, [[s.x, 322], [w.at[0] + 14, 322], [w.at[0] + 14, w.at[1]]]);
          else send(s, w.at);
        } else send(s, w.at);
        s.where = w.where; s.zone = w.zone || null; s.ring = !!w.ring; s.live = seen;
      }

      // 2. customers the simulator no longer holds: they walk out. Those it counted as lost go red.
      var walkouts = first ? 0 : Math.max(0, lost.walkouts - counted.walkouts);
      var walkedOn = first ? 0 : Math.max(0, lost.turned_away - counted.turned_away);
      counted.walkouts = lost.walkouts; counted.turned_away = lost.turned_away;
      for (id in S) {
        s = S[id];
        if (s.live === seen) continue;
        var gaveUp = walkouts > 0 && s.where === "pickup" && s.ring;
        if (gaveUp) { walkouts--; shown.no_seat++; }
        extras.push({ kind: gaveUp ? "lost" : "leaving", x: s.x, y: s.y, path: wayOut([s.x, s.y], s.where === "seat"), v: WALK * (gaveUp ? 0.8 : 1), wait: 0, tag: gaveUp ? "no seat, left" : null, tagFor: 2.4 });
        delete S[id];
      }
      var k;
      for (k = 0; walkouts > 0; walkouts--, k++) { // counted between two frames, before a figure could be drawn; they leave one after another
        shown.no_seat++;
        extras.push({ kind: "lost", x: 318 + k * 24, y: 446, path: wayOut([318 + k * 24, 446], false), v: WALK * 0.8, wait: k * APART_S, tag: "no seat, left", tagFor: 2.4 });
      }
      // 3. came up to the end of the queue in the walkway, looked, and walked on
      for (k = 0; walkedOn > 0; walkedOn--, k++) {
        shown.walked_on++;
        var end = qSlot(Math.max(st.queue.length, QUEUE_ROOM)), far = LANE[0] + rnd() * (LANE[1] - LANE[0]);
        extras.push({ kind: "lost", x: Math.min(end[0] + 150 + rnd() * 60, RIGHT), y: 574 + rnd() * 6, v: WALK * 0.85, wait: k * APART_S, tag: "walked on", walkedOn: true, tagFor: 2.2,
          path: [[end[0] + 22, 572, LOOK_S], [end[0] - 10, far], [LEFT, far]] });
      }
      // 4. passers-by
      if (first) { for (i = 0; i < 4; i++) passer(LEFT + rnd() * (RIGHT - LEFT)); nextPasser = PASSER_EVERY_S * rnd(); }
      nextPasser -= dt;
      if (nextPasser <= 0) { passer(null); nextPasser = PASSER_EVERY_S * (0.35 + 1.3 * rnd()) / Math.min(st.rate_multiplier || 1, 2); }

      // 5. everyone takes a step
      for (id in S) walk(S[id], dt, true);
      for (i = extras.length - 1; i >= 0; i--) {
        var e = extras[i];
        if (e.tag && !(e.wait > 0 && e.kind === "lost")) e.tagFor -= dt;
        walk(e, dt, false);
        if (!e.path.length && !(e.wait > 0)) extras.splice(i, 1);
      }
      first = false;

      var out = [];
      for (id in S) { s = S[id]; out.push({ x: s.x, y: s.y, kind: "customer", id: id, where: s.where, zone: s.zone, app: !!s.app, seated: s.where === "seat" && !s.path.length, ring: s.ring && !s.path.length }); }
      // one label at a time: the newest walk-away carries it, so labels never pile up
      var labelled = -1;
      for (i = extras.length - 1; i >= 0; i--) if (extras[i].tag && extras[i].tagFor > 0 && !(extras[i].wait > 0 && !extras[i].moved)) { labelled = i; break; }
      extras.forEach(function (e, n) { out.push({ x: e.x, y: e.y, kind: e.kind, where: null, tag: n === labelled ? e.tag : null, walkedOn: !!e.walkedOn, hidden: e.wait > 0 && !e.moved }); });
      return out;
    }

    function passer(x) {
      var toRight = rnd() < 0.5, y = LANE[0] + rnd() * (LANE[1] - LANE[0]);
      extras.push({ kind: "passer", x: x == null ? (toRight ? LEFT : RIGHT) : x, y: y, path: [[toRight ? RIGHT : LEFT, y]], v: STROLL[0] + rnd() * (STROLL[1] - STROLL[0]), wait: 0 });
    }

    // For a still picture taken after the clock was jumped forward: every customer is put where they were heading.
    function settle() {
      for (var id in S) { var s = S[id]; if (s.path.length) { var p = s.path[s.path.length - 1]; s.x = p[0]; s.y = p[1]; s.path = []; } }
    }

    return { update: update, settle: settle, shown: function () { return { walked_on: shown.walked_on, no_seat: shown.no_seat }; } };
  }

  return { create: create, WALK: WALK };
})();
