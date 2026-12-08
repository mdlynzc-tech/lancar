/* Floor drawing for the simulation. Attached to LancarDash (no extra global):
   LancarDash.createFloor(canvas) -> { draw(simState) }. */
(function () {
  "use strict";

  var W = 680, H = 600;
  var MAX_ZOOM = 1.7;      // labels grow by up to this much when the drawing is shown small
  var SIGN = '"DIN Alternate", "Bahnschrift", "Arial Narrow", system-ui, sans-serif';
  // The page's own colours (css/app.css), so the drawing and the board match. The values here are
  // used when the page has no stylesheet, for example in a test.
  var C = {
    floor: "#ffffff", walkway: "#e4e6e1", wall: "#15191c", zone: "#7d848b", text: "#15191c", muted: "#586068",
    queue: "#1d4fc4", drink: "#b77400", seat: "#bf2a16", seated: "#15191c", sent: "#1d4fc4",
    tableClean: "#ffffff", tableDirty: "#ffe37a", tableLine: "#586068", crew: "#ffffff", crewLine: "#15191c",
    counter: "#e4e6e1", closed: "#f2f3f0", hatch: "#d3d6d1", crumb: "#5f4200"
  };
  var FROM_CSS = { text: "--text", wall: "--text", seated: "--text", crewLine: "--text", muted: "--muted", tableLine: "--muted",
    queue: "--accent", sent: "--accent", drink: "--drink", seat: "--spill", tableDirty: "--busy-bg", crumb: "--busy", hatch: "--line" };
  var ZONE_RECT = {
    seat_a: { x: 50, y: 40, w: 270, h: 250 },
    seat_b: { x: 350, y: 40, w: 290, h: 250 },
    pickup: { x: 320, y: 340, w: 310, h: 100 },
    queue:  { x: 50, y: 484, w: 182, h: 44 }
  };
  var TABLE_POS = {
    seat_a: [[100, 90], [185, 90], [270, 90], [100, 200], [185, 200], [270, 200]],
    seat_b: [[405, 90], [495, 90], [585, 90], [450, 200], [540, 200]]
  };
  var HOME_EXTRA = [600, 500]; // a part-timer who joins later stands at the end of the bar
  var HOME = { Aina: [270, 500], Chong: [400, 500], Dina: [500, 500], Ben: [250, 328] };
  var ZONE_SPOT = { seat_a: [185, 145], seat_b: [495, 150], queue: [120, 432], pickup: [475, 420] };
  var SHOP = { x: 30, y: 20, w: 620, h: 520 };

  function createFloor(canvas) {
    var ctx = canvas.getContext("2d");
    var zoom = 1;
    var css = window.getComputedStyle ? window.getComputedStyle(document.documentElement) : null;
    if (css) Object.keys(FROM_CSS).forEach(function (k) { var v = css.getPropertyValue(FROM_CSS[k]).trim(); if (v) C[k] = v; });

    function fit() {
      var dpr = window.devicePixelRatio || 1;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      // Shown at 400 px wide, 12 px text would be 7 px on screen, so the text is drawn larger.
      zoom = canvas.clientWidth ? Math.max(1, Math.min(MAX_ZOOM, W / canvas.clientWidth)) : 1;
    }

    // Text on a backing, kept inside the canvas. Plain text sits on the floor colour; a name tag
    // (fill given) is white on that colour, the same tag the board shows.
    function label(text, x, y, align, px, fill) {
      px = Math.round((px || 12) * zoom);
      ctx.font = (fill ? "700 " : "") + px + "px " + (fill ? SIGN : "system-ui, -apple-system, sans-serif");
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      var w = ctx.measureText(text).width, pad = fill ? 5 : 3;
      var x0 = align === "right" ? x - w : align === "center" ? x - w / 2 : x;
      x0 = Math.max(pad, Math.min(W - pad - w, x0));
      ctx.fillStyle = fill || "rgba(255,255,255,0.9)";
      ctx.fillRect(x0 - pad, y - px / 2 - 3, w + pad * 2, px + 6);
      ctx.fillStyle = fill ? "#ffffff" : C.text;
      ctx.fillText(text, x0, y + (fill ? 1 : 0));
    }

    function dot(x, y, colour, r) {
      ctx.beginPath();
      ctx.arc(x, y, r || 6, 0, Math.PI * 2);
      ctx.fillStyle = colour;
      ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,0.25)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    function acLabel(mode, setpoint) {
      if (mode === "on") return "AC on " + setpoint + "°C";
      if (mode === "eco") return "AC eco " + setpoint + "°C";
      return "AC off";
    }

    function dashedRect(r) {
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = C.zone;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.restore();
    }

    function drawZoneFrame(id, st, title) {
      var r = ZONE_RECT[id];
      var open = id !== "seat_a" && id !== "seat_b" || st.zonesOpen[id];
      if (!open) {
        ctx.fillStyle = C.closed;
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.save();
        ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
        ctx.strokeStyle = C.hatch; ctx.lineWidth = 1;
        for (var x = -r.h; x < r.w; x += 12) {
          ctx.beginPath(); ctx.moveTo(r.x + x, r.y + r.h); ctx.lineTo(r.x + x + r.h, r.y); ctx.stroke();
        }
        ctx.restore();
      }
      dashedRect(r);
      var ac = st.ac[id], above = r.y - 6 - 6 * zoom, inside = r.y + 9 + 6 * zoom;
      if (id === "queue") { label(title, r.x + r.w, above, "right"); return; }
      label(title, r.x + 8, id === "pickup" ? above : inside);
      label((open ? "" : "closed · ") + acLabel(ac.mode, ac.setpoint_c), r.x + r.w - 8, id === "pickup" ? above : inside, "right", 11);
    }

    function drawTable(x, y, tb) {
      ctx.fillStyle = tb.state === "dirty" ? C.tableDirty : C.tableClean;
      ctx.strokeStyle = tb.state === "occupied" ? C.seated : C.tableLine;
      ctx.lineWidth = tb.state === "occupied" ? 2 : 1;
      ctx.fillRect(x - 13, y - 13, 26, 26);
      ctx.strokeRect(x - 13, y - 13, 26, 26);
      // two seats
      [-21, 21].forEach(function (dx) {
        ctx.beginPath(); ctx.arc(x + dx, y, 5, 0, Math.PI * 2);
        ctx.fillStyle = C.tableClean; ctx.fill();
        ctx.strokeStyle = C.tableLine; ctx.lineWidth = 1; ctx.stroke();
      });
      if (tb.state === "dirty") {
        ctx.fillStyle = C.crumb;
        [[-5, -4], [3, 2], [-2, 6]].forEach(function (p) { ctx.fillRect(x + p[0], y + p[1], 3, 3); });
      }
      if (tb.state === "occupied") dot(x + 21, y, C.seated, 6);
    }

    function draw(st) {
      fit();
      ctx.clearRect(0, 0, W, H);

      // Walkway and shop floor
      ctx.fillStyle = C.walkway;
      ctx.fillRect(0, SHOP.y + SHOP.h, W, H - SHOP.y - SHOP.h);
      ctx.fillStyle = C.floor;
      ctx.fillRect(SHOP.x, SHOP.y, SHOP.w, SHOP.h);
      ctx.strokeStyle = C.wall;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(120, SHOP.y + SHOP.h); ctx.lineTo(SHOP.x + SHOP.w, SHOP.y + SHOP.h);
      ctx.lineTo(SHOP.x + SHOP.w, SHOP.y); ctx.lineTo(SHOP.x, SHOP.y); ctx.lineTo(SHOP.x, SHOP.y + SHOP.h);
      ctx.lineTo(60, SHOP.y + SHOP.h);
      ctx.stroke();
      label("Mall walkway", 400, 584, "center");

      // Zones
      drawZoneFrame("seat_a", st, "Seating A");
      drawZoneFrame("seat_b", st, "Seating B");
      drawZoneFrame("pickup", st, "Pickup");
      drawZoneFrame("queue", st, "Queue · 8 places inside");

      // Tables
      ["seat_a", "seat_b"].forEach(function (id) {
        var list = st.tables[id];
        for (var i = 0; i < list.length; i++) drawTable(TABLE_POS[id][i][0], TABLE_POS[id][i][1], list[i]);
      });

      // Pickup shelf with finished drinks
      ctx.fillStyle = C.counter; ctx.strokeStyle = C.tableLine; ctx.lineWidth = 1;
      ctx.fillRect(330, 352, 290, 18); ctx.strokeRect(330, 352, 290, 18);
      for (var d = 0; d < st.shelf; d++) {
        ctx.fillStyle = C.drink;
        ctx.fillRect(338 + d * 16, 356, 8, 10);
      }

      // Till and bar
      ctx.strokeStyle = C.tableLine; ctx.lineWidth = 1;
      ctx.fillStyle = C.counter; ctx.fillRect(240, 460, 60, 80); ctx.strokeRect(240, 460, 60, 80);
      ctx.fillStyle = C.counter; ctx.fillRect(320, 460, 310, 80); ctx.strokeRect(320, 460, 310, 80);
      label("Till", 270, 528, "center");
      label("Bar", 350, 528, "center");
      for (var p = 0; p < st.bar.pending; p++) {
        ctx.fillStyle = C.muted; ctx.fillRect(560 + p * 11, 520, 6, 6);
      }

      // Customers
      for (var i = 0; i < st.queue.length; i++) {
        if (i < 8) dot(205 - i * 20, 506, C.queue, 6);
        else {
          var k = i - 8;
          dot(205 - (k % 10) * 20, 562 + Math.floor(k / 10) * 16, C.queue, 6);
        }
      }
      if (st.atTill) {
        dot(226, 506, C.seated, 6);
        var f = 1 - st.atTill.left_s / st.atTill.total_s;
        ctx.fillStyle = C.wall; ctx.fillRect(244, 452, 52 * Math.max(0, Math.min(1, f)), 4);
      }
      for (var w = 0; w < st.pickup.length; w++) {
        var perRow = 14;
        dot(342 + (w % perRow) * 21, 400 + Math.floor(w / perRow) * 18, st.pickup[w].seat_wait ? C.seat : C.drink, 6);
      }
      label("Door", 90, 554, "center"); // after the customers: a long queue spills out past it

      // Crew
      var spotUsed = {};
      for (var c = 0; c < st.crew.length; c++) {
        var cr = st.crew[c], pos;
        if (cr.on_break) pos = [612, 572];
        else if (cr.where) pos = ZONE_SPOT[cr.where] || HOME[cr.name] || HOME_EXTRA;
        else pos = HOME[cr.name] || HOME_EXTRA;
        // Two crew sent to the same zone would print on top of each other; stack them.
        var n = spotUsed[pos] || 0;
        spotUsed[pos] = n + 1;
        pos = [pos[0], pos[1] + n * Math.round(14 + 9 * zoom)];
        dot(pos[0], pos[1], C.crew, 7);
        ctx.beginPath(); ctx.arc(pos[0], pos[1], 7, 0, Math.PI * 2);
        ctx.strokeStyle = C.crewLine; ctx.lineWidth = 2; ctx.stroke();
        var doing = cr.task === "take_orders" ? " · taking orders" : " · clearing";
        var notYet = cr.on_break && st.now_s < cr.from_s; // shift has not started: say when it does
        var starts = notYet ? " · from " + ("0" + Math.floor(cr.from_s / 3600)).slice(-2) + ":" + ("0" + Math.floor(cr.from_s % 3600 / 60)).slice(-2) : "";
        var name = cr.name + (notYet ? starts : cr.on_break ? " · break" : cr.phase === "do" || cr.phase === "orders" ? doing : "");
        var fill = cr.on_break ? C.muted : cr.where ? C.sent : C.text; // sent somewhere: the board's blue tag
        ctx.font = "700 " + Math.round(11 * zoom) + "px " + SIGN;
        if (pos[0] + 14 + ctx.measureText(name).width + 6 > W) label(name, pos[0] - 14, pos[1], "right", 11, fill);
        else label(name, pos[0] + 14, pos[1], "left", 11, fill);
      }
      // Drink progress above each barista
      for (var m = 0; m < st.bar.making.length; m++) {
        var mk = st.bar.making[m], home = m === 0 ? HOME.Chong : HOME.Dina;
        var g = 1 - mk.left_s / mk.total_s;
        ctx.fillStyle = C.hatch; ctx.fillRect(home[0] - 14, home[1] - 22, 28, 4);
        ctx.fillStyle = C.drink; ctx.fillRect(home[0] - 14, home[1] - 22, 28 * Math.max(0, Math.min(1, g)), 4);
      }
    }

    return { draw: draw };
  }

  window.LancarDash.createFloor = createFloor;
})();
