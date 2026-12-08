/* Floor drawing for the simulation. Attached to LancarDash (no extra global):
   LancarDash.createFloor(canvas) -> { draw(simState) }. */
(function () {
  "use strict";

  var W = 680, H = 600;
  var C = {
    floor: "#fbfbf9", walkway: "#ececea", wall: "#4a4d52", zone: "#8a8f98", text: "#2f3337", muted: "#6b7280",
    queue: "#0b6bcb", drink: "#b7791f", seat: "#6b46c1", seated: "#2f3337",
    tableClean: "#ffffff", tableDirty: "#e6d8b8", tableLine: "#6b7280", crew: "#ffffff", crewLine: "#1f2937",
    shelf: "#d9e6f7", closed: "#f1f1ee"
  };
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
  var HOME = { Aina: [270, 500], Chong: [400, 500], Dina: [500, 500], Ben: [335, 316] };
  var ZONE_SPOT = { seat_a: [185, 145], seat_b: [495, 150], queue: [140, 468], pickup: [475, 420] };
  var SHOP = { x: 30, y: 20, w: 620, h: 520 };

  function createFloor(canvas) {
    var ctx = canvas.getContext("2d");

    function fit() {
      var dpr = window.devicePixelRatio || 1;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function label(text, x, y, align) {
      ctx.font = "12px system-ui, -apple-system, sans-serif";
      ctx.textAlign = align || "left";
      ctx.textBaseline = "middle";
      var w = ctx.measureText(text).width;
      var x0 = align === "right" ? x - w : x;
      ctx.fillStyle = "rgba(251,251,249,0.9)";
      ctx.fillRect(x0 - 3, y - 8, w + 6, 16);
      ctx.fillStyle = C.text;
      ctx.fillText(text, x, y);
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
        ctx.strokeStyle = "#d4d4d0"; ctx.lineWidth = 1;
        for (var x = -r.h; x < r.w; x += 12) {
          ctx.beginPath(); ctx.moveTo(r.x + x, r.y + r.h); ctx.lineTo(r.x + x + r.h, r.y); ctx.stroke();
        }
        ctx.restore();
      }
      dashedRect(r);
      var ac = st.ac[id];
      var text = title + " · " + acLabel(ac.mode, ac.setpoint_c) + (open ? "" : " · closed");
      if (id === "queue") label(text, r.x + r.w, r.y - 11, "right");
      else label(text, r.x + 8, id === "pickup" ? r.y - 11 : r.y + 14);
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
        ctx.fillStyle = "#8a6d1f";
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
      label("Walkway (mall)", 640, 590, "right");
      label("Door", 90, 556, "center");

      // Zones
      drawZoneFrame("seat_a", st, "Seating A · 6 tables");
      drawZoneFrame("seat_b", st, "Seating B · 5 tables");
      drawZoneFrame("pickup", st, "Pickup");
      drawZoneFrame("queue", st, "Queue · room for 8");

      // Tables
      ["seat_a", "seat_b"].forEach(function (id) {
        var list = st.tables[id];
        for (var i = 0; i < list.length; i++) drawTable(TABLE_POS[id][i][0], TABLE_POS[id][i][1], list[i]);
      });

      // Pickup shelf with finished drinks
      ctx.fillStyle = C.shelf; ctx.strokeStyle = C.tableLine; ctx.lineWidth = 1;
      ctx.fillRect(330, 352, 310, 18); ctx.strokeRect(330, 352, 310, 18);
      label("Pickup shelf", 336, 361);
      for (var d = 0; d < st.shelf; d++) {
        ctx.fillStyle = C.queue;
        ctx.fillRect(420 + d * 16, 356, 8, 10);
      }

      // Till and bar
      ctx.fillStyle = "#f0f0ed"; ctx.strokeStyle = C.tableLine; ctx.lineWidth = 1;
      ctx.fillRect(240, 460, 60, 80); ctx.strokeRect(240, 460, 60, 80);
      label("Till", 270, 532, "center");
      ctx.fillRect(320, 460, 310, 80); ctx.strokeRect(320, 460, 310, 80);
      label("Bar", 350, 532, "center");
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

      // Crew
      for (var c = 0; c < st.crew.length; c++) {
        var cr = st.crew[c], pos;
        if (cr.on_break) pos = [612, 578];
        else if (cr.where) pos = ZONE_SPOT[cr.where] || HOME[cr.name] || HOME_EXTRA;
        else pos = HOME[cr.name] || HOME_EXTRA;
        dot(pos[0], pos[1], C.crew, 7);
        ctx.beginPath(); ctx.arc(pos[0], pos[1], 7, 0, Math.PI * 2);
        ctx.strokeStyle = C.crewLine; ctx.lineWidth = 2; ctx.stroke();
        ctx.font = "11px system-ui, -apple-system, sans-serif";
        ctx.textAlign = "left"; ctx.textBaseline = "middle";
        ctx.fillStyle = C.text;
        ctx.fillText(cr.name + (cr.on_break ? " (break)" : cr.phase === "do" ? " (clearing)" : ""), pos[0] + 10, pos[1]);
      }
      // Drink progress above each barista
      for (var m = 0; m < st.bar.making.length; m++) {
        var mk = st.bar.making[m], home = m === 0 ? HOME.Chong : HOME.Dina;
        var g = 1 - mk.left_s / mk.total_s;
        ctx.fillStyle = "#dddddd"; ctx.fillRect(home[0] - 14, home[1] - 22, 28, 4);
        ctx.fillStyle = C.drink; ctx.fillRect(home[0] - 14, home[1] - 22, 28 * Math.max(0, Math.min(1, g)), 4);
      }
    }

    return { draw: draw };
  }

  window.LancarDash.createFloor = createFloor;
})();
