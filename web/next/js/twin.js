/* LancarTwin: the shop as a paper model, drawn in isometric on a plain 2D canvas. No library.
   create(canvas) -> { draw(simState), setView("iso" | "plan"), view() }.

   Two sources, kept apart on purpose:
   - the figures and the furniture come from the simulated shop itself (what a camera would see);
   - the heat and the numbers printed on the floor come from the last counts Lancar received.
   So when the feed is cut the people keep moving, and the heat stops and goes grey.

   How it is drawn: everything flat (floor, heat, lettering, table tops) is painted through one
   affine transform of the floor plane. Everything with height is a box with a top and two visible
   sides, sorted from the back of the shop to the front. Long boxes are cut into short pieces so
   the sort also works for a person standing beside a counter. */
window.LancarTwin = (function () {
  "use strict";

  var CX = 340, CY = 304;          // the middle of the model, in plan units (the plan is 680 by 600)
  var WALL_H = 62, KERB_H = 8, BASE = 12;
  var BODY = 15, HEAD_R = 4.3;     // a standing figure
  var CREW_WALK = 150, CREW_CATCH_S = 1.2, HURRY = 2 /* nobody moves at more than twice a walk */; // crew pace in plan units per second, and how far behind they may fall
  var BAR_GAP = [[286, 500], [286, 452]];  // the way round the end of the bar
  var QUEUE_ROOM = 8, SPILL_SHOW_MIN = 10;              // places inside the shop
  var SIGN = '"DIN Alternate", "Bahnschrift", "Arial Narrow", system-ui, sans-serif';

  var C = {
    ink: "#26231f", inkSoft: "rgba(38,35,31,0.56)", white: "#ffffff",
    floor: "#f4ead6", floorLine: "#dccdaa", walk: "#dbd8d0", walkLine: "#c9c5bb",
    wallTop: "#ffffff", wallLit: "#fbf8f1", wallDark: "#e7e0d1",
    top: "#ffffff", lit: "#ece5d6", dark: "#d6cdba",
    baseLit: "#cdc5b4", baseDark: "#b9b09c",
    dirty: "#ffe37a", crumb: "#5f4200", drink: "#b77400",
    accent: "#1d4fc4", spill: "#bf2a16", busy: "#ffe37a", muted: "#6d6a63", passer: "#b4aea2", viaApp: "#0e9a84",
    amber: [240, 160, 32], red: [214, 58, 28], grey: [128, 124, 116],
    machine: "#33302b", machineLit: "#4a463f", machineDark: "#24221e"
  };

  var ZONE = {
    seat_a: { x: 50, y: 40, w: 270, h: 250, name: "SEATING A", label: [58, 276], heat: [185, 165, 150, 130] },
    seat_b: { x: 350, y: 40, w: 290, h: 250, name: "SEATING B", label: [358, 276], heat: [495, 165, 160, 130] },
    pickup: { x: 306, y: 384, w: 330, h: 76, name: "PICKUP", label: [312, 376], heat: [464, 420, 176, 44] },
    queue:  { x: 44, y: 488, w: 188, h: 38, name: "QUEUE", label: [46, 458], heat: [136, 506, 124, 36] }
  };
  var ZONE_IDS = ["seat_a", "seat_b", "pickup", "queue"];
  var TABLE_POS = {
    seat_a: [[100, 90], [185, 90], [270, 90], [100, 200], [185, 200], [270, 200]],
    seat_b: [[405, 90], [495, 90], [585, 90], [450, 200], [540, 200]]
  };
  // Where each person works. A floater with no task is the third pair of hands on the bar: that is
  // what the simulator does with them (its bar has room for two baristas and one helper).
  var HOME = { Aina: [276, 506], Chong: [384, 510], Dina: [472, 510], Ben: [562, 510] };
  var HOME_EXTRA = [624, 510];     // a part-timer who joins later stands at the end of the bar
  var WAY_IN = [[90, 566], [90, 462]]; // from the walkway in through the door, for someone starting a shift
  var AWAY = [640, 574];           // on a break, or the shift has not started: out on the walkway
  var ZONE_SPOT = { seat_a: [185, 145], seat_b: [495, 148], queue: [152, 480], pickup: [300, 428] };
  var ZONE_SHORT = { seat_a: "Seating A", seat_b: "Seating B", queue: "queue", pickup: "pickup" };
  var DOOR = [60, 120];            // the gap in the front wall
  // One camera to a zone, and a fifth outside the door. look: the point on the floor its lens is aimed at.
  // Camera 5 has no zone of its own in the counts Lancar acts on: it watches who comes in and who
  // walks on, which is how a shop would measure customers lost. area: the ground it reads.
  var CAMERAS = [
    { id: 1, zone: "seat_a", name: "Seating A", x: 185, y: 20, on: "north", look: [185, 190] },
    { id: 2, zone: "seat_b", name: "Seating B", x: 495, y: 20, on: "north", look: [495, 190] },
    { id: 3, zone: "pickup", name: "Pick-up", x: 250, y: 488, on: "post", foot: 26, look: [430, 436] }, // on a post at the end of the counter
    { id: 4, zone: "queue", name: "Queue", x: 30, y: 452, on: "west", look: [170, 528] },
    { id: 5, zone: "door", name: "Outside", x: 436, y: 607, on: "post", foot: 0, face: -1, look: [170, 568], area: { x: 24, y: 548, w: 390, h: 62 } } // on a post at the far edge of the walkway, looking back at the door
  ];
  var LENS_Z = WALL_H - 13.5;
  // On the back wall of each seating zone: one air-conditioning unit (x is its left end) and two lamps.
  var AIRCON = [{ zone: "seat_a", x: 92 }, { zone: "seat_b", x: 556 }];
  var AIRCON_W = 56;
  var LAMPS = [{ zone: "seat_a", x: 58 }, { zone: "seat_a", x: 262 }, { zone: "seat_b", x: 392 }, { zone: "seat_b", x: 636 }];

  function mix(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
  function rgba(c, a) { return "rgba(" + Math.round(c[0]) + "," + Math.round(c[1]) + "," + Math.round(c[2]) + "," + a.toFixed(3) + ")"; }
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  function hhmm(s) { return ("0" + Math.floor(s / 3600)).slice(-2) + ":" + ("0" + Math.floor(s % 3600 / 60)).slice(-2); }

  // How full a zone is, from the counts alone: 0 is empty, 1 is at its limit, above 1 is past it.
  function load(id, z) {
    if (!z) return 0;
    if (id === "queue") return z.people / QUEUE_ROOM;
    if (id === "pickup") return Math.max(z.people / 12, (z.drinks_waiting || 0) / 8);
    if (z.open === false) return 0;
    return z.people / ((z.seats || 2) / 2); // one party to a table
  }

  function create(canvas) {
    var ctx = canvas.getContext("2d");
    var dpr = 1, cw = 0, ch = 0;
    var V = { c: 1, sn: 0, k: 1, zk: 0, s: 1, ox: 0, oy: 0 };
    var still = /[?&]manual=1\b/.test(window.location.search); // a stepped recording starts on the finished view
    var view = { t: still ? 1 : 0, to: 1 };                     // 0 is the plan, 1 is the model
    var crewAt = {}, shown = {}, first = true, frameNo = 0, lastNow = -1;
    var crowd = window.LancarCrowd.create(TABLE_POS), figures = [];
    var picked = {}, hover = 0, last = null, leads = []; // the cameras whose views are open, the one under the pointer, the last frame
    var health = { unknown: {} }, wired = false;

    // ---------- projection ----------

    function P(x, y, z) {
      var dx = x - CX, dy = y - CY;
      return [V.ox + V.s * (dx * V.c - dy * V.sn), V.oy + V.s * ((dx * V.sn + dy * V.c) * V.k - (z || 0) * V.zk)];
    }
    function depth(x, y) { return (x - CX) * V.sn + (y - CY) * V.c; }
    function plane(z) {
      var s = V.s * dpr;
      ctx.setTransform(s * V.c, s * V.k * V.sn, -s * V.sn, s * V.k * V.c,
        dpr * V.ox - s * (CX * V.c - CY * V.sn), dpr * V.oy - s * V.k * (CX * V.sn + CY * V.c) - s * (z || 0) * V.zk);
    }
    function screen() { ctx.setTransform(dpr, 0, 0, dpr, 0, 0); }

    function fit() {
      dpr = window.devicePixelRatio || 1;
      cw = canvas.clientWidth || 880; ch = canvas.clientHeight || 520;
      var pw = Math.round(cw * dpr), ph = Math.round(ch * dpr);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      var e = 1 - Math.pow(1 - view.t, 3), th = e * Math.PI / 4;
      V.c = Math.cos(th); V.sn = Math.sin(th); V.k = 1 - 0.5 * e; V.zk = 0.9 * e; V.s = 1; V.ox = 0; V.oy = 0;
      var minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9;
      [[-14, -6], [694, -6], [694, 612], [-14, 612]].forEach(function (q) {
        [-BASE, WALL_H + 16].forEach(function (z) {
          var p = P(q[0], q[1], z);
          minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); miny = Math.min(miny, p[1]); maxy = Math.max(maxy, p[1]);
        });
      });
      var padX = 10, padTop = 8 + 62 * (1 - e), padBottom = 16;
      V.s = Math.min((cw - 2 * padX) / (maxx - minx), (ch - padTop - padBottom) / (maxy - miny));
      V.ox = (cw - (maxx - minx) * V.s) / 2 - minx * V.s;
      V.oy = padTop + (ch - padTop - padBottom - (maxy - miny) * V.s) / 2 - miny * V.s;
    }

    // ---------- pieces ----------

    function face(pts, fill) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (var i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
      ctx.closePath();
      ctx.fillStyle = fill; ctx.fill();
      ctx.strokeStyle = fill; ctx.lineWidth = 0.7; ctx.stroke(); // seals the hairline between two pieces
    }

    // A box: the top and the two sides the viewer can see (front and right).
    function box(x, y, w, d, z0, h, top, lit, dark, noRight) {
      var z1 = z0 + h;
      if (V.zk > 0.02 && h > 0) {
        face([P(x, y + d, z0), P(x + w, y + d, z0), P(x + w, y + d, z1), P(x, y + d, z1)], lit);
        if (!noRight) face([P(x + w, y, z0), P(x + w, y + d, z0), P(x + w, y + d, z1), P(x + w, y, z1)], dark);
      }
      face([P(x, y, z1), P(x + w, y, z1), P(x + w, y + d, z1), P(x, y + d, z1)], top);
    }

    function figure(x, y, o) {
      var h = o.seated ? 10 : BODY, r = HEAD_R * V.s, wd = 7.2 * V.s;
      var a = P(x, y, 3.4), b = P(x, y, h), hd = P(x, y, h + 6.5);
      ctx.lineCap = "round";
      if (o.line) {
        ctx.strokeStyle = o.line; ctx.lineWidth = wd + 2.2;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.beginPath(); ctx.arc(hd[0], hd[1], r + 1.1, 0, Math.PI * 2); ctx.fillStyle = o.line; ctx.fill();
      }
      ctx.strokeStyle = o.fill; ctx.lineWidth = wd;
      ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
      ctx.beginPath(); ctx.arc(hd[0], hd[1], r, 0, Math.PI * 2); ctx.fillStyle = o.fill; ctx.fill();
    }

    function roundRect(x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.arcTo(x + w, y, x + w, y + r, r);
      ctx.lineTo(x + w, y + h - r); ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
      ctx.lineTo(x + r, y + h); ctx.arcTo(x, y + h, x, y + h - r, r);
      ctx.lineTo(x, y + r); ctx.arcTo(x, y, x + r, y, r);
      ctx.closePath();
    }

    // ---------- the flat pass: floor, heat, lettering, shadows ----------

    function hatch(r, colour, gap) {
      ctx.save();
      ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
      ctx.strokeStyle = colour; ctx.lineWidth = 1.2;
      for (var x = -r.h; x < r.w; x += gap) { ctx.beginPath(); ctx.moveTo(r.x + x, r.y + r.h); ctx.lineTo(r.x + x + r.h, r.y); ctx.stroke(); }
      ctx.restore();
    }

    function blob(cx, cy, rx, ry, colour, alpha) {
      if (alpha <= 0.004) return;
      ctx.save();
      ctx.translate(cx, cy); ctx.scale(1, ry / rx);
      var g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, rgba(colour, alpha)); g.addColorStop(0.55, rgba(colour, alpha * 0.62)); g.addColorStop(1, rgba(colour, 0));
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    function heatColour(l) { return mix(C.amber, C.red, clamp((l - 0.62) / 0.5, 0, 1)); }
    function heatAlpha(l) { return l < 0.18 ? 0 : 0.2 + 0.5 * clamp((l - 0.18) / 0.9, 0, 1); }

    function flat(st, see) {
      plane(0);
      // the walkway, with paving joints
      ctx.fillStyle = C.walk; ctx.fillRect(-14, 546, 708, 66);
      ctx.strokeStyle = C.walkLine; ctx.lineWidth = 1;
      for (var x = 20; x < 694; x += 56) { ctx.beginPath(); ctx.moveTo(x, 546); ctx.lineTo(x, 612); ctx.stroke(); }
      ctx.beginPath(); ctx.moveTo(-14, 579); ctx.lineTo(694, 579); ctx.stroke();
      // the shop floor, and the doorway through the front wall
      ctx.fillStyle = C.floor; ctx.fillRect(22, 12, 634, 534);
      // the back-left wall keeps the low light off a strip of floor
      var sh = ctx.createLinearGradient(30, 0, 66, 0);
      sh.addColorStop(0, "rgba(70,52,20,0.13)"); sh.addColorStop(1, "rgba(70,52,20,0)");
      ctx.fillStyle = sh; ctx.fillRect(30, 20, 36, 520);

      ZONE_IDS.forEach(function (id) {
        var r = ZONE[id], closed = (id === "seat_a" || id === "seat_b") && !st.zonesOpen[id];
        if (closed) { ctx.fillStyle = "rgba(74,62,40,0.13)"; ctx.fillRect(r.x, r.y, r.w, r.h); hatch(r, "rgba(120,105,70,0.28)", 13); } // lights dimmed
        ctx.save();
        ctx.setLineDash([7, 5]); ctx.strokeStyle = C.floorLine; ctx.lineWidth = 1.4;
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.restore();
      });

      // Heat: how full each zone is, from the counts Lancar has. Grey where it cannot see.
      ctx.save();
      ctx.beginPath(); ctx.rect(30, 20, 620, 520); ctx.rect(-14, 546, 708, 66); ctx.rect(DOOR[0], 540, DOOR[1] - DOOR[0], 6); ctx.clip();
      ZONE_IDS.forEach(function (id) {
        var z = see.zones[id], h = ZONE[id].heat, dark = see.lost || !!see.unknown[id];
        var want = load(id, z), cur = shown[id] == null || first ? want : shown[id] + (want - shown[id]) * 0.08;
        shown[id] = cur;
        if (dark) {
          blob(h[0], h[1], h[2], h[3], C.grey, 0.34);
          hatch(ZONE[id], "rgba(60,56,50,0.3)", 9);
          return;
        }
        ctx.globalCompositeOperation = "multiply";
        blob(h[0], h[1], h[2], h[3], heatColour(cur), heatAlpha(cur));
        if (cur > 0.75) blob(h[0], h[1], h[2] * 0.55, h[3] * 0.6, heatColour(cur), heatAlpha(cur) * 0.5);
        if (id === "queue" && cur > 1) {
          var out = clamp((cur - 1) * QUEUE_ROOM, 0, 8);
          blob(96 + out * 11, 566, 44 + out * 12, 24, C.red, 0.3 + 0.045 * out);
        }
        ctx.globalCompositeOperation = "source-over";
      });
      ctx.restore();

      // Lettering printed on the floor: the zone and the count Lancar holds for it.
      ZONE_IDS.forEach(function (id) {
        var r = ZONE[id], z = see.zones[id], at = r.label;
        var closed = (id === "seat_a" || id === "seat_b") && !st.zonesOpen[id];
        var dark = see.lost || !!see.unknown[id];
        ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
        ctx.font = "700 14px " + SIGN; ctx.fillStyle = C.inkSoft;
        ctx.fillText(r.name, at[0], at[1]);
        var w = ctx.measureText(r.name).width;
        if (closed) {
          var unit = st.ac && st.ac[id];
          ctx.font = "700 12.5px " + SIGN; ctx.fillStyle = C.muted;
          ctx.fillText("CLOSED", at[0] + w + 10, at[1]);
          ctx.fillText("AIR-CON " + (unit ? unit.setpoint_c + " °C" + (unit.mode === "eco" ? " ECO" : "") : "TURNED DOWN") + " · LIGHTS DIMMED", at[0], at[1] - 19);
          return;
        }
        if (!z) return;
        ctx.font = "700 33px " + SIGN; ctx.fillStyle = dark ? C.muted : C.ink;
        var n = String(z.people) + (dark ? "?" : "");
        ctx.fillText(n, at[0] + w + 9, at[1] + 2);
      });

      // The spot Lancar is sending someone to.
      see.calls.forEach(function (c) {
        var s = ZONE_SPOT[c.zone];
        if (!s) return;
        var pulse = c.waiting ? 0.5 + 0.5 * Math.sin(frameNo / 7) : 0;
        ctx.beginPath(); ctx.arc(s[0], s[1], 17 + pulse * 9, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(29,79,196," + (c.waiting ? 0.85 - pulse * 0.45 : 0.45) + ")"; ctx.lineWidth = c.waiting ? 3 : 1.6; ctx.stroke();
        if (c.waiting) { ctx.beginPath(); ctx.arc(s[0], s[1], 9, 0, Math.PI * 2); ctx.fillStyle = "rgba(29,79,196,0.2)"; ctx.fill(); }
      });
      screen();
    }

    function shadows(list) {
      plane(0);
      ctx.fillStyle = "rgba(70,52,20,0.13)";
      list.forEach(function (o) {
        if (o.shadow) { ctx.beginPath(); ctx.ellipse(o.x + o.shadow * 0.42, o.y - o.shadow * 0.2, o.shadow, o.shadow * 0.74, 0, 0, Math.PI * 2); ctx.fill(); }
      });
      screen();
    }

    // ---------- what stands on the floor ----------

    function tableOf(x, y, tb, dim) {
      return { x: x, y: y, shadow: 17, draw: function () {
        box(x - 4, y - 4, 8, 8, 0, 13, C.lit, C.lit, C.dark);
        box(x - 13, y - 13, 26, 26, 13, 3, tb.state === "dirty" ? C.dirty : dim ? "#f6f1e6" : C.top, C.lit, C.dark);
        if (tb.state === "dirty") {
          plane(16); ctx.fillStyle = C.crumb;
          [[-6, -5], [3, 2], [-2, 6], [6, -7]].forEach(function (q) { ctx.fillRect(x + q[0], y + q[1], 3.4, 3.4); });
          screen();
        } else if (tb.state === "occupied") box(x + 3, y - 3, 5, 5, 16, 6, C.drink, "#9a6200", "#7f5100");
      } };
    }
    function stoolOf(x, y) { return { x: x, y: y, shadow: 6, draw: function () { box(x - 4.5, y - 4.5, 9, 9, 0, 8, C.top, C.lit, C.dark); } }; }

    function furniture(st, list) {
      var i, x, y;
      ["seat_a", "seat_b"].forEach(function (id) {
        var t = st.tables[id], dim = !st.zonesOpen[id];
        for (i = 0; i < t.length; i++) {
          x = TABLE_POS[id][i][0]; y = TABLE_POS[id][i][1];
          list.push(tableOf(x, y, t[i], dim), stoolOf(x - 21, y), stoolOf(x + 21, y));
        }
      });
      // the till, across the end of the queue
      list.push({ x: 247, y: 506, draw: function () {
        box(240, 484, 14, 46, 0, 26, C.top, C.lit, C.dark);
        box(242, 500, 10, 12, 26, 9, C.machineLit, C.machine, C.machineDark);
      } });
      // the bar, in short pieces; the last piece shows its end
      var piece = 332 / 9;
      for (i = 0; i < 9; i++) (function (k) {
        var x0 = 300 + k * piece;
        list.push({ x: x0 + piece / 2, y: 475, draw: function () {
          box(x0, 468, piece, 14, 0, 26, C.top, C.lit, C.dark, k < 8);
          if (k === 0) box(308, 470, 22, 10, 26, 17, C.machineLit, C.machine, C.machineDark); // the espresso machine
          // a cup fills in front of each barista while a drink is being made
          [[2, 0], [5, 1]].forEach(function (b) {
            var mk = st.bar.making[b[1]];
            if (k === b[0] && mk) { var f = clamp(1 - mk.left_s / mk.total_s, 0.08, 1), cx0 = b[1] ? 497 : 397; box(cx0, 472, 6, 6, 26, 8 * f, C.drink, "#9a6200", "#7f5100"); }
          });
          // finished drinks wait at the pickup end
          for (var d = 0; d < Math.min(st.shelf, 14); d++) {
            var dx = 622 - d * 9.5;
            if (dx >= x0 && dx < x0 + piece) box(dx, 472, 5.5, 5.5, 26, 7, C.drink, "#9a6200", "#7f5100");
          }
        } });
      })(i);
      // low front and right walls, cut in pieces, with a doorway
      for (x = 24; x < 656; x += 36) (function (x0) {
        var x1 = Math.min(x0 + 36, 656);
        if (x1 <= DOOR[0] || x0 >= DOOR[1]) list.push({ x: (x0 + x1) / 2, y: 543, draw: function () { box(x0, 540, x1 - x0, 6, 0, KERB_H, C.wallTop, C.wallLit, C.wallDark, x1 < 656); } });
        else {
          var a1 = Math.min(x1, DOOR[0]), b0 = Math.max(x0, DOOR[1]);
          if (a1 > x0) list.push({ x: (x0 + a1) / 2, y: 543, draw: function () { box(x0, 540, a1 - x0, 6, 0, KERB_H, C.wallTop, C.wallLit, C.wallDark); } });
          if (x1 > b0) list.push({ x: (b0 + x1) / 2, y: 543, draw: function () { box(b0, 540, x1 - b0, 6, 0, KERB_H, C.wallTop, C.wallLit, C.wallDark, true); } });
        }
      })(x);
      [DOOR[0] - 4, DOOR[1]].forEach(function (px) { list.push({ x: px + 2, y: 543, draw: function () { box(px, 540, 4, 6, 0, 40, C.wallTop, C.wallLit, C.wallDark); } }); });
      for (y = 20; y < 540; y += 40) (function (y0) {
        list.push({ x: 653, y: y0 + 20, draw: function () { box(650, y0, 6, 40, 0, KERB_H, C.wallTop, C.wallLit, C.wallDark); } });
      })(y);
      // the sign at the door, on a post outside
      list.push({ x: 40, y: 556, shadow: 5, draw: function () {
        box(39, 555, 3, 3, 0, 30, C.machineLit, C.machine, C.machineDark);
        box(29, 555, 24, 3, 30, 15, C.machineLit, C.machine, C.machineDark);
        var p = P(41, 558, 37.5);
        ctx.fillStyle = see_tone === "ok" ? "#7fd39a" : see_tone === "full" ? "#ff8a73" : C.busy;
        ctx.fillRect(p[0] - 6 * V.s, p[1] - 1.6 * V.s, 12 * V.s, 3.2 * V.s);
      } });
    }
    var see_tone = "ok";

    function people(st, list, tags, dt) {
      var app = window.LancarApp, m = app ? app.sim.metrics() : { walkouts: 0, turned_away: 0 };
      figures = crowd.update(st, m, dt);
      figures = figures.filter(function (f) { return !f.hidden; }); // queued up to set off, not yet in the picture
      figures.forEach(function (f) {
        var look = f.kind === "passer" ? { fill: C.passer } : f.kind === "lost" ? { fill: C.spill } : { fill: f.app ? C.viaApp : C.ink, seated: f.seated };
        list.push({ x: f.x + (f.seated ? 0.5 : 0), y: f.y + (f.seated ? 0.5 : 0), shadow: f.seated ? 0 : 5.5, ring: f.ring, draw: function () { figure(f.x, f.y, look); } });
        if (f.tag) tags.push({ x: f.x, y: f.y, z: BODY + 15, text: f.tag, bg: C.spill, fg: C.white });
      });
    }

    function behindBar(p) { return p[1] > 482 && p[1] < 540 && p[0] > 254; }
    function crew(st, list, tags, dt) {
      var used = {};
      // Drinks being made, handed out to the people standing at the bar in roster order. The simulator
      // only says how many are in progress; who holds which is drawn, not simulated.
      var making = st.bar && st.bar.making ? st.bar.making.length : 0;
      st.crew.forEach(function (cr) {
        var pos = cr.on_break ? AWAY : cr.where ? ZONE_SPOT[cr.where] || HOME[cr.name] || HOME_EXTRA : HOME[cr.name] || HOME_EXTRA;
        var key = pos[0] + "," + pos[1], n = used[key] || 0;
        used[key] = n + 1;
        var tx = pos[0] + n * 18, ty = pos[1] + n * 4;
        var e = crewAt[cr.name] || (crewAt[cr.name] = { x: tx, y: ty, tx: tx, ty: ty, path: [] });
        if (e.tx !== tx || e.ty !== ty) {
          var from = behindBar([e.x, e.y]), to = behindBar([tx, ty]), leaving = pos === AWAY, arriving = e.tx === AWAY[0] && e.ty === AWAY[1];
          var round = BAR_GAP.slice().reverse(); // from the floor to behind the bar
          e.path = (arriving ? WAY_IN.concat(to ? round : []) : leaving ? (from ? BAR_GAP : []).concat(WAY_IN.slice().reverse()) : from === to ? [] : from ? BAR_GAP.slice() : round).concat([[tx, ty]]);
          e.tx = tx; e.ty = ty;
        }
        var left = 0, px = e.x, py = e.y;
        e.path.forEach(function (q) { left += Math.hypot(q[0] - px, q[1] - py); px = q[0]; py = q[1]; });
        var go = Math.min(Math.max(CREW_WALK, left / CREW_CATCH_S), CREW_WALK * HURRY) * dt;
        while (go > 0 && e.path.length) {
          var q = e.path[0], d = Math.hypot(q[0] - e.x, q[1] - e.y);
          if (d <= go) { e.x = q[0]; e.y = q[1]; go -= d; e.path.shift(); } else { e.x += (q[0] - e.x) / d * go; e.y += (q[1] - e.y) / d * go; go = 0; }
        }
        var there = !e.path.length;
        var sent = !!cr.where, notYet = cr.on_break && st.now_s < cr.from_s;
        // at a station: a barista or helper with a drink steps up to the counter and back; the till turns to each customer
        var atPost = there && !sent && !cr.on_break, onBar = atPost && (cr.role === "bar" || cr.role === "floater");
        var busy = onBar ? making-- > 0 : atPost && cr.role === "till" && !!st.atTill;
        e.ph = busy ? (e.ph || 0) + dt * (onBar ? 2.6 : 3.4) : 0;
        var lean = busy ? 0.5 - 0.5 * Math.cos(e.ph) : 0;
        var fx = e.x + (onBar ? 5 * Math.sin(e.ph / 2) : 0), fy = e.y - (onBar ? 15 : 5) * lean;
        list.push({ x: fx, y: fy, shadow: 6, draw: function () { figure(fx, fy, sent ? { fill: C.accent, line: C.white } : { fill: C.white, line: C.ink }); } });
        var text = cr.name;
        if (notYet) text += " · from " + hhmm(cr.from_s);
        else if (cr.on_break) text += " · break";
        else if (sent && !there) text += " → " + (ZONE_SHORT[cr.where] || cr.where);
        else if (sent) text += cr.task === "take_orders" ? " · second till" : " · clearing";
        else if (onBar && cr.role === "floater") text += busy ? " · on the bar" : " · spare";
        tags.push({ x: e.x, y: e.y, z: BODY + 17, text: text, bg: cr.on_break ? C.muted : sent ? C.accent : C.ink, fg: C.white });
        // the till person is away on a task: nobody takes orders at the counter until they are back
        if (sent && cr.role === "till") tags.push({ x: HOME[cr.name] ? HOME[cr.name][0] : 276, y: 506, z: BODY + 17, text: "Counter paused", bg: C.busy, fg: C.ink });
      });
    }

    // Air-conditioning units and lamps on the back wall. A closed zone's unit shows its raised set
    // temperature and its lamps are dimmed; nothing is ever switched off. The lamps are drawn only:
    // the simulator has no lighting power, so no kWh is claimed for them.
    function fittings(st) {
      var iso = V.zk > 0.02;
      if (iso) {
        // glow on the wall face: x runs along the wall, z up it
        var o = P(0, 20, 0), ex = P(1, 20, 0), ez = P(0, 20, 1);
        ctx.save();
        ctx.setTransform(dpr * (ex[0] - o[0]), dpr * (ex[1] - o[1]), dpr * (ez[0] - o[0]), dpr * (ez[1] - o[1]), dpr * o[0], dpr * o[1]);
        ctx.beginPath(); ctx.rect(30, 0, 620, WALL_H); ctx.clip();
        LAMPS.forEach(function (l) {
          var full = st.zonesOpen[l.zone] !== false, r = full ? 38 : 15, g = ctx.createRadialGradient(l.x, 45, 0, l.x, 45, r);
          g.addColorStop(0, "rgba(255,200,84," + (full ? 0.62 : 0.2) + ")"); g.addColorStop(1, "rgba(255,200,84,0)");
          ctx.fillStyle = g; ctx.fillRect(l.x - r, 45 - r, 2 * r, 2 * r);
        });
        ctx.restore();
      }
      LAMPS.forEach(function (l) {
        var full = st.zonesOpen[l.zone] !== false;
        box(l.x - 3.5, 20, 7, 4, 42, 7, full ? "#fff3cf" : "#e6e0d2", full ? "#ffd876" : "#cfc7b6", full ? "#e9bb4f" : "#b9b1a0");
      });
      AIRCON.forEach(function (a) {
        var unit = (st.ac && st.ac[a.zone]) || { mode: "on", setpoint_c: 24 }, eco = unit.mode !== "on";
        box(a.x, 20, AIRCON_W, 7, 35, 13, "#f3f5f6", "#dde2e5", "#c4cace");
        if (!iso) return;
        // the outlet along the bottom, and the air coming out of it: three streams cooling, one in eco
        var l0 = P(a.x + 4, 27, 38.5), l1 = P(a.x + AIRCON_W - 4, 27, 38.5);
        ctx.strokeStyle = "#6f777d"; ctx.lineWidth = Math.max(1, 1.5 * V.s); ctx.lineCap = "round";
        ctx.beginPath(); ctx.moveTo(l0[0], l0[1]); ctx.lineTo(l1[0], l1[1]); ctx.stroke();
        ctx.strokeStyle = eco ? "rgba(34,122,74,0.5)" : "rgba(29,79,196,0.42)"; ctx.lineWidth = Math.max(1, 1.3 * V.s);
        (eco ? [0.5] : [0.2, 0.5, 0.8]).forEach(function (t) {
          var x = a.x + AIRCON_W * t, p0 = P(x, 29, 34), p1 = P(x, 42, 21);
          ctx.beginPath(); ctx.moveTo(p0[0], p0[1]); ctx.lineTo(p1[0], p1[1]); ctx.stroke();
        });
        var led = P(a.x + AIRCON_W - 5, 27, 44.5);
        ctx.beginPath(); ctx.arc(led[0], led[1], 1.5 * V.s, 0, Math.PI * 2); ctx.fillStyle = eco ? "#2f8d54" : C.accent; ctx.fill();
        // its set temperature, lettered on the wall above it
        var at = P(a.x + AIRCON_W / 2, 20, 55);
        ctx.font = "700 " + Math.max(9.5, 12.5 * V.s).toFixed(1) + "px " + SIGN; ctx.textAlign = "center"; ctx.textBaseline = "middle";
        ctx.fillStyle = eco ? "#1f7a45" : C.inkSoft;
        ctx.fillText(unit.setpoint_c + " °C" + (unit.mode === "eco" ? " ECO" : ""), at[0], at[1]);
        ctx.textAlign = "left";
      });
    }

    // Wall cameras hang on the two tall walls, behind everything. A post camera stands in the room, so it is sorted with the furniture.
    function cameras(see, tags, list) {
      CAMERAS.forEach(function (cam) {
        var blocked = !!see.unknown[cam.zone] && !see.lost;
        var north = cam.on === "north", post = cam.on === "post";
        function body() {
          if (post) { box(cam.x - 1.5, cam.y - 1.5, 3, 3, cam.foot, WALL_H - 17 - cam.foot, C.machineLit, C.machine, C.machineDark); box(cam.x - (cam.face === -1 ? 5 : 4), cam.y - 5, 9, 10, WALL_H - 17, 7, C.machineLit, C.machine, C.machineDark); }
          else if (north) box(cam.x - 5, cam.y, 10, 9, WALL_H - 17, 7, C.machineLit, C.machine, C.machineDark);
          else box(cam.x, cam.y - 5, 9, 10, WALL_H - 17, 7, C.machineLit, C.machine, C.machineDark);
          var q = lens(cam), led = P(q[0], q[1], q[2]);
          var blink = see.fresh && frameNo % 30 < 15;
          ctx.beginPath(); ctx.arc(led[0], led[1], 2.1 * V.s, 0, Math.PI * 2);
          ctx.fillStyle = blocked || see.lost ? C.spill : blink ? "#58d184" : "#2f8d54"; ctx.fill();
        }
        if (post) list.push({ x: cam.x, y: cam.y, shadow: 0, draw: body }); else body();
        var tx = post ? cam.x : north ? cam.x : cam.x + 6, ty = post ? cam.y : north ? cam.y + 6 : cam.y;
        if (blocked) tags.push({ x: tx, y: ty, z: WALL_H + 2, text: "camera blocked", bg: C.spill, fg: C.white });
        else if (picked[cam.id] || cam.id === hover) tags.push({ x: tx, y: ty, z: WALL_H + 2, text: "Camera " + cam.id + " · " + cam.name, bg: C.accent, fg: C.white });
      });
    }
    function lens(cam) { return cam.on === "post" ? [cam.x + 5 * (cam.face || 1), cam.y, LENS_Z] : cam.on === "north" ? [cam.x, cam.y + 9, LENS_Z] : [cam.x + 9, cam.y, LENS_Z]; }

    // The area each camera reads: rays from the lens to the corners of its zone on the floor.
    function cones(see) {
      CAMERAS.forEach(function (cam) {
        if (see.unknown[cam.zone] && !see.lost) return; // a blocked lens reads nothing
        var r = cam.area || ZONE[cam.zone], l = lens(cam), from = P(l[0], l[1], l[2]);
        var foot = [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]].map(function (q) { return P(q[0], q[1], 0); });
        var strong = picked[cam.id] || cam.id === hover, col = see.lost ? "110,106,98" : "29,79,196";
        ctx.fillStyle = "rgba(" + col + "," + (strong ? 0.1 : 0.025) + ")";
        for (var i = 0; i < 4; i++) {
          var a = foot[i], b = foot[(i + 1) % 4];
          ctx.beginPath(); ctx.moveTo(from[0], from[1]); ctx.lineTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.closePath(); ctx.fill();
        }
        ctx.strokeStyle = "rgba(" + col + "," + (strong ? 0.75 : 0.22) + ")"; ctx.lineWidth = strong ? 1.4 : 1;
        ctx.setLineDash(see.lost ? [3, 4] : []);
        foot.forEach(function (q) { ctx.beginPath(); ctx.moveTo(from[0], from[1]); ctx.lineTo(q[0], q[1]); ctx.stroke(); });
        ctx.setLineDash([]);
        if (strong) { ctx.beginPath(); foot.forEach(function (q, k) { if (k) ctx.lineTo(q[0], q[1]); else ctx.moveTo(q[0], q[1]); }); ctx.closePath(); ctx.stroke(); }
      });
    }

    function drawTags(tags) {
      if (view.t !== view.to) return; // while the view is still turning
      ctx.font = "700 11.5px " + SIGN; ctx.textBaseline = "middle"; ctx.textAlign = "left";
      var boxes = [];
      tags.forEach(function (t) {
        var p = P(t.x, t.y, t.z), w = ctx.measureText(t.text).width + 13, h = 18;
        var b = { x: clamp(p[0] - w / 2, 3, cw - w - 3), y: p[1] - h, w: w, h: h, t: t, px: p[0], py: p[1] };
        for (var pass = 0; pass < 4; pass++) boxes.forEach(function (o) {
          if (b.x < o.x + o.w + 2 && o.x < b.x + b.w + 2 && b.y < o.y + o.h + 1 && o.y < b.y + b.h + 1) b.y = o.y - h - 2;
        });
        boxes.push(b);
      });
      boxes.forEach(function (b) {
        ctx.strokeStyle = b.t.bg; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(b.px, b.py + 7); ctx.lineTo(b.px, b.y + b.h); ctx.stroke();
        roundRect(b.x, b.y, b.w, b.h, 9); ctx.fillStyle = b.t.bg; ctx.fill();
        ctx.fillStyle = b.t.fg; ctx.fillText(b.t.text, b.x + 6.5, b.y + b.h / 2 + 0.5);
      });
    }

    // ---------- what Lancar can see right now ----------

    function seeing(st) {
      var app = window.LancarApp, see = { zones: {}, unknown: health.unknown || {}, lost: false, fresh: true, calls: [], notice: null };
      if (!app) return see;
      if (!wired) { wired = true; app.bus.subscribe("feed-health", function (h) { if (h) health = h; }); }
      var msg = app.dash.latest(), feed = app.dash.feed();
      if (msg) msg.zones.forEach(function (z) { see.zones[z.id] = z; });
      see.lost = feed === "lost"; see.fresh = feed === "fresh";
      app.dash.records().forEach(function (r) {
        if (r.status === "waiting") see.calls.push({ zone: r.alert.zone, waiting: true });
        else if (r.status === "on_it" && !r.outcome_done && r.dispatched_to) see.calls.push({ zone: r.alert.zone, waiting: false });
      });
      // "At capacity, sent no one": the newest note to the supervisor, while it still holds.
      var log = app.dash.log(), sec = window.LancarRules.seconds;
      for (var i = log.length - 1; i >= 0; i--) {
        var row = log[i];
        if (row.kind === "alert" && row.alert.type === "take_orders") break;
        if (row.kind === "notice") { if (st.now_s - sec(row.t) <= 300) see.notice = row; break; }
      }
      // Lancar's own 5-minute trend for the queue, read from the line the engine writes on its board.
      var trend = see.fresh ? document.querySelector('#dashboard [data-ref="trend"]') : null;
      var mins = trend ? /walkway in \D*(\d+) min/.exec(trend.textContent) : null;
      see.spill = mins && !see.calls.length && !see.unknown.queue && +mins[1] <= SPILL_SHOW_MIN ? +mins[1] : null;
      var adv = msg && window.LancarDoor ? (see.lost || health.blind ? window.LancarDoor.adviseBlind(msg) : window.LancarDoor.advise(msg)) : null;
      see_tone = adv ? adv.tone : "ok";
      return see;
    }

    // ---------- one frame ----------

    function draw(st, moved) {
      frameNo++;
      var dt = moved == null ? 1 / 60 : Math.min(moved, 0.12);
      if (st.now_s < lastNow) { crewAt = {}; first = true; }
      lastNow = st.now_s;
      if (view.t !== view.to) { view.t += (view.to - view.t) * 0.07; if (Math.abs(view.to - view.t) < 0.002) view.t = view.to; }
      fit();
      var see = seeing(st);
      screen();
      ctx.clearRect(0, 0, cw, ch);

      // the board the model stands on, and its shadow on the table
      var b = [[-14, -6], [694, -6], [694, 612], [-14, 612]];
      ctx.save();
      ctx.shadowColor = "rgba(62,48,22,0.26)"; ctx.shadowBlur = 34 * V.s; ctx.shadowOffsetY = 20 * V.s * (0.4 + 0.6 * V.zk);
      face(b.map(function (q) { return P(q[0], q[1], -BASE); }), C.baseDark);
      ctx.restore();
      box(-14, -6, 708, 618, -BASE, BASE, C.walk, C.baseLit, C.baseDark);

      flat(st, see);

      var list = [], tags = [];
      furniture(st, list);
      people(st, list, tags, dt);
      crew(st, list, tags, dt);
      shadows(list);

      // the two tall walls stand behind everything
      box(22, 12, 634, 8, 0, WALL_H, C.wallTop, C.wallLit, C.wallDark);
      box(22, 20, 8, 526, 0, WALL_H, C.wallTop, C.wallLit, C.wallDark);
      fittings(st);
      cameras(see, tags, list);
      // a thin line from each camera to the small picture that sits beside it
      if (view.t === view.to) leads.forEach(function (l) {
        var cam = CAMERAS[l.id - 1], q = lens(cam), p = P(q[0], q[1], q[2] + 4);
        ctx.strokeStyle = "rgba(23,24,26,0.5)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(p[0], p[1]); ctx.lineTo(l.x, l.y); ctx.stroke();
      });
      cones(see);

      // a red ring under anyone standing with a drink and no seat
      plane(0);
      list.forEach(function (o) {
        if (!o.ring) return;
        ctx.beginPath(); ctx.arc(o.x, o.y, 9, 0, Math.PI * 2); ctx.strokeStyle = C.spill; ctx.lineWidth = 2.4; ctx.stroke();
      });
      screen();

      list.forEach(function (o) { o.d = depth(o.x, o.y); });
      list.sort(function (p, q) { return p.d - q.d; });
      for (var i = 0; i < list.length; i++) list[i].draw();

      if (see.notice) tags.push({ x: 120, y: 500, z: 66, text: "Bar at its limit · Lancar sends no one", bg: C.busy, fg: C.ink });
      else if (see.spill) tags.push({ x: 120, y: 500, z: 66, text: "Queue at the door in about " + see.spill + " min", bg: C.white, fg: C.ink });
      drawTags(tags);
      first = false;
      last = { st: st, see: see, figures: figures, crew: st.crew.map(function (cr) { var e = crewAt[cr.name]; return { name: cr.name, x: e.x, y: e.y, sent: !!cr.where, away: cr.on_break }; }) };
    }

    // The camera under a point of the canvas, in CSS pixels from its top-left corner.
    function cameraAt(px, py) {
      var best = null, near = 24;
      if (view.t !== view.to) return null;
      CAMERAS.forEach(function (cam) {
        var l = lens(cam), p = P(l[0], l[1], l[2] + 4), d = Math.hypot(p[0] - px, p[1] - py);
        if (d < near) { near = d; best = cam; }
      });
      return best;
    }

    var api = {
      draw: draw,
      figures: function () { return figures; },
      last: function () { return last; },
      cameraAt: cameraAt,
      // where a camera's lens is on the canvas, in CSS pixels; null while the view is turning
      lensAt: function (id) { if (view.t !== view.to) return null; var q = lens(CAMERAS[id - 1]), p = P(q[0], q[1], q[2] + 4); return { x: p[0], y: p[1] }; },
      at: function (x, y, z) { var p = P(x, y, z); return { x: p[0], y: p[1] }; }, // a point of the plan on the canvas, in CSS pixels
      leads: function (list) { leads = list || []; },
      pick: function (ids) { picked = {}; (ids || []).forEach(function (id) { picked[id] = true; }); },
      hover: function (id) { hover = id || 0; },
      lostShown: function () { return crowd.shown(); },
      settle: function () { crowd.settle(); for (var n in crewAt) { var e = crewAt[n]; if (e.path && e.path.length) { var p = e.path[e.path.length - 1]; e.x = p[0]; e.y = p[1]; e.path = []; } } },
      setView: function (name) { view.to = name === "plan" ? 0 : 1; },
      view: function () { return view.to === 0 ? "plan" : "iso"; }
    };
    twin.current = api;
    return api;
  }

  var twin = { create: create, load: load, current: null,
    geo: { ZONE: ZONE, TABLE_POS: TABLE_POS, CAMERAS: CAMERAS, DOOR: DOOR, WALL_H: WALL_H, KERB_H: KERB_H, BODY: BODY, HEAD_R: HEAD_R, C: C, SIGN: SIGN } };
  return twin;
})();
