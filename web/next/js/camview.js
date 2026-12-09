/* The view from each camera, one box to a camera: the same simulated shop, drawn in perspective from
   the camera's place on the wall, with the zone it reads marked on the floor and a box on everyone
   it counts. A small live picture sits beside each camera on the model; click it (or the camera) for
   the large box. "All cameras" opens all the large boxes side by side.

   This is what the AI at the network edge would be looking at. It is simulated. The boxes are drawn
   from where the simulator has each person; the count under the picture is the last count Lancar
   received, so the two agree while the feed is fresh. Passers-by get no box: they are in no zone. */
(function () {
  "use strict";

  var W = 336, H = 206;                 // the picture, in its own units; each box scales it to fit
  var EYE_Z = 56, NEAR = 6;
  var FOV = { seat_a: 118, seat_b: 118, pickup: 100, queue: 96, door: 92 }; // degrees across the picture

  function start(twin) {
    var G = window.LancarTwin.geo, C = G.C;
    var row = document.getElementById("nx-cams"), all = document.getElementById("nx-cam-all"), small = document.getElementById("nx-cam-thumbs");
    if (!row || !twin) return;
    var shop = document.getElementById("twin");
    var ctx = null, M = null, F = 1, tick = 0;
    // Each small picture hangs from a point on the outside of the building, so it stays clear of the
    // model at any size. HANG: that point in plan units, [model view, plan view]. BESIDE: from there
    // to the picture's centre, in CSS pixels.
    var HANG = {
      1: [[185, 12, G.WALL_H], [185, -6, 0]], 2: [[495, 12, G.WALL_H], [495, -6, 0]],
      3: [[22, 236, G.WALL_H], [-14, 270, 0]], 4: [[22, 452, G.WALL_H], [-14, 462, 0]],
      5: [[300, 612, -10], [694, 579, 0]]
    };
    var BESIDE = { 1: [[30, -58], [0, -44]], 2: [[40, -58], [0, -44]], 3: [[-44, -72], [-64, 0]], 4: [[-84, -44], [-64, 0]], 5: [[-50, 62], [64, 0]] };
    var THUMB_W = 104, THUMB_H = 66;

    // one box for each camera, in camera order
    var boxes = G.CAMERAS.map(function (cam) {
      var el = document.createElement("figure");
      el.className = "nx-cam"; el.hidden = true; el.setAttribute("data-cam", cam.id);
      el.innerHTML = "<header><b><span class='nx-cam-word'>Camera </span>" + cam.id + " · " + cam.name + "</b><button type='button' class='nx-cam-x' aria-label='Close camera " + cam.id + "'>Close</button></header>" +
        "<canvas role='img' aria-label='The shop as camera " + cam.id + " sees it, simulated'></canvas>" +
        "<figcaption><i>" + (cam.area ? "Counted at the door" : "Sent to Lancar") + "</i><span data-c='counts'></span><small>" + (cam.area
          ? "<span class='long'>Simulated. This is how a shop would measure customers lost. No alert reads it.</span><span class='short'>Simulated. Measures customers lost.</span>"
          : "<span class='long'>What the edge AI sees. Simulated. Frames are dropped; only the count leaves.</span><span class='short'>Simulated. Only the count leaves.</span>") + "</small></figcaption>";
      row.appendChild(el);
      var box = { cam: cam, el: el, canvas: el.querySelector("canvas"), counts: el.querySelector("[data-c='counts']"), open: false, text: "", got: null };
      box.ctx = box.canvas.getContext("2d");
      if (small) {
        var th = document.createElement("button");
        th.type = "button"; th.className = "nx-cam-thumb"; th.hidden = true; th.setAttribute("data-cam", cam.id);
        th.setAttribute("aria-label", "Camera " + cam.id + ", " + cam.name + ": enlarge"); th.title = "Camera " + cam.id + " · " + cam.name;
        th.innerHTML = "<canvas></canvas>";
        small.appendChild(th);
        box.thumb = th; box.tcanvas = th.querySelector("canvas"); box.tctx = box.tcanvas.getContext("2d");
        th.addEventListener("click", function () { twin.hover(0); show(cam.id); });
        th.addEventListener("mouseenter", function () { twin.hover(cam.id); });
        th.addEventListener("mouseleave", function () { twin.hover(0); });
      }
      el.querySelector(".nx-cam-x").addEventListener("click", function () { close(cam.id); });
      return box;
    });

    // ---------- the lens ----------
    function aim(cam) {
      var eye = cam.on === "post" ? [cam.x + 5 * (cam.face || 1), cam.y, EYE_Z] : cam.on === "north" ? [cam.x, cam.y + 9, EYE_Z] : [cam.x + 9, cam.y, EYE_Z];
      var f = [cam.look[0] - eye[0], cam.look[1] - eye[1], -eye[2]], n = Math.hypot(f[0], f[1], f[2]);
      f = [f[0] / n, f[1] / n, f[2] / n];
      var r = [-f[1], f[0], 0], rn = Math.hypot(r[0], r[1]);
      r = [r[0] / rn, r[1] / rn, 0];
      var u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]];
      M = { eye: eye, f: f, r: r, u: u };
      F = (W / 2) / Math.tan(FOV[cam.zone] * Math.PI / 360);
    }
    function cam3(x, y, z) {
      var d = [x - M.eye[0], y - M.eye[1], (z || 0) - M.eye[2]];
      return [d[0] * M.r[0] + d[1] * M.r[1], d[0] * M.u[0] + d[1] * M.u[1] + d[2] * M.u[2], d[0] * M.f[0] + d[1] * M.f[1] + d[2] * M.f[2]];
    }
    function px(c) { return [W / 2 + F * c[0] / c[2], H / 2 - F * c[1] / c[2]]; }
    // A flat shape in the shop, cut where it passes behind the lens.
    function shape(pts) {
      var c = pts.map(function (p) { return cam3(p[0], p[1], p[2]); }), out = [];
      for (var i = 0; i < c.length; i++) {
        var a = c[i], b = c[(i + 1) % c.length], ain = a[2] >= NEAR, bin = b[2] >= NEAR;
        if (ain) out.push(a);
        if (ain !== bin) { var t = (NEAR - a[2]) / (b[2] - a[2]); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]); }
      }
      return out.map(px);
    }
    function fill(pts, colour, stroke) {
      var s = shape(pts);
      if (s.length < 3) return;
      ctx.beginPath(); s.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.closePath();
      if (colour) { ctx.fillStyle = colour; ctx.fill(); ctx.strokeStyle = colour; ctx.lineWidth = 0.6; ctx.stroke(); }
      if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
    }
    function rect(x, y, w, d, z) { return [[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]]; }
    // A box: only the faces turned towards the lens.
    function box(x, y, w, d, z0, h, top, side, dark) {
      var z1 = z0 + h, e = M.eye;
      if (e[1] < y) fill([[x, y, z0], [x + w, y, z0], [x + w, y, z1], [x, y, z1]], dark);
      if (e[1] > y + d) fill([[x, y + d, z0], [x + w, y + d, z0], [x + w, y + d, z1], [x, y + d, z1]], side);
      if (e[0] < x) fill([[x, y, z0], [x, y + d, z0], [x, y + d, z1], [x, y, z1]], side);
      if (e[0] > x + w) fill([[x + w, y, z0], [x + w, y + d, z0], [x + w, y + d, z1], [x + w, y, z1]], dark);
      if (e[2] > z1) fill(rect(x, y, w, d, z1), top);
    }
    function far(x, y) { return Math.hypot(x - M.eye[0], y - M.eye[1]); }

    // A standing or seated figure. Returns the box around it on the picture, or null when out of shot.
    function person(x, y, look) {
      var h = look.seated ? 10 : G.BODY, a = cam3(x, y, 3.4), b = cam3(x, y, h), hd = cam3(x, y, h + 6.5);
      if (a[2] < NEAR * 2 || hd[2] < NEAR * 2) return null;
      var pa = px(a), pb = px(b), ph = px(hd), wd = Math.max(1.4, F * 7.2 / b[2]), r = Math.max(1, F * G.HEAD_R / hd[2]);
      ctx.lineCap = "round";
      if (look.line) {
        ctx.strokeStyle = look.line; ctx.lineWidth = wd + 2;
        ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
        ctx.beginPath(); ctx.arc(ph[0], ph[1], r + 1, 0, Math.PI * 2); ctx.fillStyle = look.line; ctx.fill();
      }
      ctx.strokeStyle = look.fill; ctx.lineWidth = wd;
      ctx.beginPath(); ctx.moveTo(pa[0], pa[1]); ctx.lineTo(pb[0], pb[1]); ctx.stroke();
      ctx.beginPath(); ctx.arc(ph[0], ph[1], r, 0, Math.PI * 2); ctx.fillStyle = look.fill; ctx.fill();
      var l = Math.min(pa[0], ph[0]) - wd / 2 - r * 0.4, rt = Math.max(pa[0], ph[0]) + wd / 2 + r * 0.4;
      return { x: l - 2, y: ph[1] - r - 2.5, w: rt - l + 4, h: pa[1] + wd / 2 - (ph[1] - r) + 4.5 };
    }

    // ---------- one picture ----------
    function counted(cam, f) {
      // outside: everyone who comes up to the door, whether they join or walk on. Passers-by are not counted.
      if (cam.area) return (f.kind === "customer" || f.kind === "lost") && f.y >= cam.area.y && f.x <= cam.area.x + cam.area.w;
      if (f.kind !== "customer") return false;
      if (cam.zone === "queue") return f.where === "queue";
      if (cam.zone === "pickup") return f.where === "pickup";
      return f.where === "seat" && f.zone === cam.zone;
    }

    // k: how many CSS pixels one unit of the picture takes in this box
    function picture(cam, now, k, dpr) {
      var st = now.st, see = now.see, i;
      aim(cam);
      ctx.setTransform(dpr * k, 0, 0, dpr * k, 0, 0);
      ctx.fillStyle = "#cfc8b8"; ctx.fillRect(0, 0, W, H);
      fill(rect(-400, -400, 1500, 1500, -1), "#bdb6a6");               // outside the shop
      fill(rect(-14, 546, 708, 66, 0), C.walk);
      fill(rect(22, 12, 634, 534, 0), C.floor);

      // the zones painted on the floor: this camera's own one is the bright one
      ["seat_a", "seat_b", "pickup", "queue"].forEach(function (id) {
        var z = G.ZONE[id], mine = id === cam.zone;
        ctx.setLineDash(mine ? [] : [4, 3]); ctx.lineWidth = mine ? 1.8 : 0.9;
        fill(rect(z.x, z.y, z.w, z.h, 0), mine ? "rgba(29,79,196,0.05)" : null, mine ? "#1d4fc4" : "rgba(140,120,80,0.55)");
        ctx.setLineDash([]);
      });
      if (cam.area) { ctx.lineWidth = 1.8; fill(rect(cam.area.x, cam.area.y, cam.area.w, cam.area.h, 0), "rgba(29,79,196,0.05)", "#1d4fc4"); }

      // the two tall walls (never the one this camera hangs on), then everything that stands on the floor
      if (cam.on !== "north") box(22, 12, 634, 8, 0, G.WALL_H, C.wallTop, C.wallLit, C.wallDark);
      if (cam.on !== "west") box(22, 20, 8, 526, 0, G.WALL_H, C.wallTop, C.wallLit, C.wallDark);

      var things = [];
      function add(x, y, draw) { things.push({ d: far(x, y), draw: draw }); }
      ["seat_a", "seat_b"].forEach(function (id) {
        st.tables[id].forEach(function (tb, n) {
          var x = G.TABLE_POS[id][n][0], y = G.TABLE_POS[id][n][1];
          add(x, y, function () {
            box(x - 4, y - 4, 8, 8, 0, 13, C.lit, C.lit, C.dark);
            box(x - 13, y - 13, 26, 26, 13, 3, tb.state === "dirty" ? C.dirty : C.top, C.lit, C.dark);
            if (tb.state === "occupied") box(x + 3, y - 3, 5, 5, 16, 6, C.drink, "#9a6200", "#7f5100");
          });
          [-21, 21].forEach(function (dx) { add(x + dx, y, function () { box(x + dx - 4.5, y - 4.5, 9, 9, 0, 8, C.top, C.lit, C.dark); }); });
        });
      });
      add(247, 506, function () { box(240, 484, 14, 46, 0, 26, C.top, C.lit, C.dark); box(242, 500, 10, 12, 26, 9, C.machineLit, C.machine, C.machineDark); });
      for (i = 0; i < 9; i++) (function (k) {
        var x0 = 300 + k * 332 / 9;
        add(x0 + 18, 475, function () { box(x0, 468, 332 / 9, 14, 0, 26, C.top, C.lit, C.dark); if (k === 0) box(308, 470, 22, 10, 26, 17, C.machineLit, C.machine, C.machineDark); });
      })(i);
      for (i = 24; i < 656; i += 36) (function (x0) {
        var x1 = Math.min(x0 + 36, 656), a1 = Math.min(x1, G.DOOR[0]), b0 = Math.max(x0, G.DOOR[1]);
        if (x1 <= G.DOOR[0] || x0 >= G.DOOR[1]) add((x0 + x1) / 2, 543, function () { box(x0, 540, x1 - x0, 6, 0, G.KERB_H, C.wallTop, C.wallLit, C.wallDark); });
        else {
          if (a1 > x0) add((x0 + a1) / 2, 543, function () { box(x0, 540, a1 - x0, 6, 0, G.KERB_H, C.wallTop, C.wallLit, C.wallDark); });
          if (x1 > b0) add((b0 + x1) / 2, 543, function () { box(b0, 540, x1 - b0, 6, 0, G.KERB_H, C.wallTop, C.wallLit, C.wallDark); });
        }
      })(i);
      add(40, 556, function () { box(39, 555, 3, 3, 0, 30, C.machineLit, C.machine, C.machineDark); box(29, 555, 24, 3, 30, 15, C.machineLit, C.machine, C.machineDark); }); // the door sign
      [G.DOOR[0] - 4, G.DOOR[1]].forEach(function (x0) { add(x0 + 2, 543, function () { box(x0, 540, 4, 6, 0, 40, C.wallTop, C.wallLit, C.wallDark); }); });
      for (i = 20; i < 540; i += 40) (function (y0) { add(653, y0 + 20, function () { box(650, y0, 6, 40, 0, G.KERB_H, C.wallTop, C.wallLit, C.wallDark); }); })(i);

      var boxes = [];
      now.figures.forEach(function (f) {
        if ((cam.area || !counted(cam, f)) && far(f.x, f.y) < 34) return; // someone passing right under the lens would fill the picture
        add(f.x, f.y, function () {
          var b = person(f.x, f.y, f.kind === "passer" ? { fill: C.passer } : f.kind === "lost" ? { fill: C.spill } : { fill: C.ink, seated: f.seated });
          if (b && counted(cam, f)) { b.alarm = cam.area ? f.walkedOn : (f.ring || f.kind === "lost"); boxes.push(b); } // outside, a red box is someone who walked on: the count under the picture
        });
      });
      now.crew.forEach(function (c) { add(c.x, c.y, function () { person(c.x, c.y, c.sent ? { fill: C.accent, line: C.white } : { fill: C.white, line: C.ink }); }); });
      things.sort(function (p, q) { return q.d - p.d; });
      things.forEach(function (t) { t.draw(); });

      // what the AI marks: one box for each person it counts in this zone
      var inShot = 0;
      boxes.forEach(function (b) {
        if (b.x + b.w < 0 || b.x > W || b.y + b.h < 0 || b.y > H) return;
        inShot++;
        ctx.strokeStyle = b.alarm ? C.spill : "#1d4fc4"; ctx.lineWidth = (k < 0.45 ? 1 : 1.3) / k;
        ctx.strokeRect(b.x, b.y, b.w, b.h);
      });

      // the corners go dark, as they do through a wide lens
      var v = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, W * 0.72);
      v.addColorStop(0, "rgba(20,16,8,0)"); v.addColorStop(1, "rgba(20,16,8,0.34)");
      ctx.fillStyle = v; ctx.fillRect(0, 0, W, H);

      // lettering is set in real pixels, so it reads the same in a small box
      var w = W * k, h = H * k, small = k < 0.8, tiny = k < 0.45;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      var blocked = !!see.unknown[cam.zone] && !see.lost;
      if (blocked || see.lost) {
        ctx.fillStyle = blocked ? "rgba(12,12,12,0.96)" : "rgba(12,12,12,0.86)"; ctx.fillRect(0, 0, w, h);
        ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = "700 " + (tiny ? 11.5 : small ? 14 : 17) + "px " + G.SIGN;
        ctx.fillText(blocked ? "Lens blocked" : "Feed lost", w / 2, tiny ? h / 2 + 5 : h / 2 - 8);
        if (!tiny) {
          ctx.font = (small ? 11.5 : 13) + "px system-ui, sans-serif"; ctx.fillStyle = "rgba(255,255,255,0.72)";
          ctx.fillText(blocked ? "Lancar marks this zone unknown" : "Lancar holds its alerts", w / 2, h / 2 + 12);
        }
      }
      // the strip a recorder burns into the picture
      ctx.textBaseline = "middle"; ctx.font = "700 " + (tiny ? 9.5 : 11) + "px " + G.SIGN;
      var label = "CAM " + cam.id, lw = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(18,17,15,0.78)";
      if (tiny) { ctx.fillRect(3, 3, lw + 7, 13); ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.fillText(label, 6.5, 10); }
      else {
        ctx.fillRect(5, 5, lw + 10, 17); ctx.fillRect(w - 61, 5, 56, 17);
        ctx.fillStyle = "#fff"; ctx.textAlign = "left"; ctx.fillText(label, 10, 14);
        ctx.textAlign = "right"; ctx.fillText(st.t.slice(11, 19), w - 10, 14);
      }

      return { boxes: boxes.length, inShot: inShot, blocked: blocked, lost: see.lost };
    }

    function line(cam, see, got) {
      if (got.lost) return "Nothing. The feed is down.";
      if (got.blocked) return "Nothing for this zone.";
      if (cam.area) {
        // who joined the queue is in the counts Lancar already gets; who walked on is this camera's own count
        var q = see.zones.queue, m = window.LancarApp.sim.metrics();
        return "<b>" + (q ? q.in_total : 0) + "</b> came in · " + (m.turned_away ? "<b class='bad'>" + m.turned_away + " walked on</b>" : "0 walked on");
      }
      var z = see.zones[cam.zone];
      if (!z) return "";
      if (cam.zone === "queue") return "<b>" + z.people + "</b> in the queue";
      if (cam.zone === "pickup") return "<b>" + z.people + "</b> waiting · " + z.drinks_waiting + (z.ready_app ? (z.drinks_waiting === 1 ? " drink ordered" : " drinks ordered") + " · " + z.ready_app + (z.ready_app === 1 ? " app order" : " app orders") + " on the shelf" : z.drinks_waiting === 1 ? " drink ready" : " drinks ready") + (z.waiting_seat ? " · <b class='bad'>" + z.waiting_seat + " with no seat</b>" : "");
      return "<b>" + z.people + "</b> seated · " + z.tables_free + " clean · " + z.dirty_tables + " dirty";
    }

    function opened() { return boxes.filter(function (b) { return b.open; }); }

    function paint(canvas, c, cam, now, dpr) {
      var cw = canvas.clientWidth;
      if (!cw) return null;
      var pw = Math.round(cw * dpr), ph = Math.round(cw * H / W * dpr);
      if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
      ctx = c;
      return picture(cam, now, cw / W, dpr);
    }

    // Put each small picture beside its camera, clear of the walls, and tell the model where to draw the line to it.
    function place() {
      var plan = twin.view() === "plan", leads = [], bw = small.clientWidth, bh = small.clientHeight;
      boxes.forEach(function (box) {
        var p = box.open || !bw ? null : twin.lensAt(box.cam.id);
        if (!p) { if (!box.thumb.hidden) box.thumb.hidden = true; return; }
        var off = BESIDE[box.cam.id][plan ? 1 : 0], from = twin.at.apply(null, HANG[box.cam.id][plan ? 1 : 0]);
        var x = Math.max(0, Math.min(bw - THUMB_W, from.x + off[0] - THUMB_W / 2)), y = Math.max(0, Math.min(bh - THUMB_H, from.y + off[1] - THUMB_H / 2));
        var key = Math.round(x) + "," + Math.round(y);
        if (box.at !== key) { box.at = key; box.thumb.style.transform = "translate(" + Math.round(x) + "px," + Math.round(y) + "px)"; }
        if (box.thumb.hidden) box.thumb.hidden = false;
        // the line ends on the nearest edge of the small picture
        leads.push({ id: box.cam.id, x: Math.max(x, Math.min(x + THUMB_W, p.x)), y: Math.max(y, Math.min(y + THUMB_H, p.y)) });
      });
      twin.leads(leads);
    }

    function frame() {
      var now = twin.last(), dpr = window.devicePixelRatio || 1;
      tick++;
      if (small) place();
      if (now) boxes.forEach(function (box) {
        if (box.open) {
          var got = paint(box.canvas, box.ctx, box.cam, now, dpr);
          if (!got) return;
          box.got = got;
          var text = line(box.cam, now.see, got);
          if (text !== box.text) { box.text = text; box.counts.innerHTML = text; }
        } else if (box.thumb && !box.thumb.hidden && tick % 2 === 0) paint(box.tcanvas, box.tctx, box.cam, now, dpr); // the small ones at half the rate
      });
      window.requestAnimationFrame(frame);
    }

    // Up to two boxes sit large beside the buttons; three or more share the width of the model.
    function arrange() {
      var on = opened();
      row.classList.toggle("wall", on.length > 2);
      twin.pick(on.map(function (b) { return b.cam.id; }));
      if (all) all.setAttribute("aria-pressed", on.length === boxes.length ? "true" : "false");
      document.body.classList.toggle("cam-open", on.length > 0);
    }
    function find(id) { return boxes.filter(function (b) { return b.cam.id === +id; })[0]; }
    function show(id) { var b = find(id); if (!b) return; b.open = true; b.el.hidden = false; arrange(); }
    // close(id) shuts one box; close() shuts them all
    function close(id) {
      boxes.forEach(function (b) { if (id == null || b.cam.id === +id) { b.open = false; b.el.hidden = true; b.text = ""; b.got = null; } });
      arrange();
    }
    function showAll() { boxes.forEach(function (b) { b.open = true; b.el.hidden = false; }); arrange(); }

    function at(e) { var r = shop.getBoundingClientRect(); return twin.cameraAt(e.clientX - r.left, e.clientY - r.top); }
    shop.addEventListener("mousemove", function (e) { var cam = at(e); twin.hover(cam ? cam.id : 0); shop.style.cursor = cam ? "pointer" : ""; });
    shop.addEventListener("mouseleave", function () { twin.hover(0); shop.style.cursor = ""; });
    shop.addEventListener("click", function (e) { var cam = at(e); if (cam) { if (find(cam.id).open) close(cam.id); else show(cam.id); } });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && opened().length) close(); });
    var play = document.getElementById("play");
    if (play) play.addEventListener("click", function () { close(); });
    if (all) all.addEventListener("click", function () { if (opened().length === boxes.length) close(); else showAll(); });

    window.requestAnimationFrame(frame);

    window.LancarCamView = {
      show: show, showAll: showAll, close: close,
      open: function () { return opened().map(function (b) { return b.cam.id; }); },
      got: function (id) { var b = find(id); return b ? b.got : null; }
    };
  }

  (function wait() {
    if (window.LancarApp && window.LancarTwin && window.LancarTwin.current) start(window.LancarTwin.current);
    else window.requestAnimationFrame(wait);
  })();
})();
