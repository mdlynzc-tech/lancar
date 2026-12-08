/* Visitor journey: flow from zone counts only. One global: LancarJourney.
   create() is pure (Little's law over a rolling 15 simulated minutes); mount() draws SVG. */
(function (g) {
  "use strict";

  var WINDOW_MS = 15 * 60 * 1000;
  var REDRAW_MS = 250;

  function zoneMap(msg) {
    var m = {};
    ((msg && msg.zones) || []).forEach(function (z) { if (z && z.id) m[z.id] = z; });
    return m;
  }

  // One sample of the counters that matter, taken from one message.
  function sampleOf(msg) {
    var t = Date.parse(msg.t);
    if (isNaN(t)) return null;
    var z = zoneMap(msg), q = z.queue || {}, p = z.pickup || {}, a = z.seat_a || {}, b = z.seat_b || {};
    return {
      t: t,
      in_total: { queue: q.in_total || 0, pickup: p.in_total || 0, seating: (a.in_total || 0) + (b.in_total || 0) },
      people: { queue: q.people || 0, pickup: p.people || 0, seating: (a.people || 0) + (b.people || 0) },
      split: { a: a.people || 0, b: b.people || 0 },
      waiting_seat: p.waiting_seat || 0
    };
  }

  /* ---------- pure ---------- */

  function create() {
    var samples = []; // oldest first; samples[0] may sit just before the window

    function add(msg) {
      var s = sampleOf(msg);
      if (!s) return;
      if (samples.length && s.t < samples[samples.length - 1].t) return; // the clock does not go back
      samples.push(s);
      var latest = s.t;
      while (samples.length > 2 && samples[1].t <= latest - WINDOW_MS) samples.shift();
    }

    function stage(name, first, last, windowSamples, minutes) {
      var entries = last.in_total[name] - first.in_total[name];
      var n = windowSamples.length, sum = 0, i;
      for (i = 0; i < n; i++) sum += windowSamples[i].people[name];
      var avgPeople = n ? sum / n : 0;
      var rate = minutes > 0 ? entries / minutes : 0;
      return {
        people: last.people[name],
        entries: entries,
        entries_per_min: rate,
        avg_people: avgPeople,
        avg_min: rate > 0 ? avgPeople / rate : null
      };
    }

    function snapshot() {
      if (!samples.length) return null;
      var last = samples[samples.length - 1];
      var start = last.t - WINDOW_MS;
      var i, first = samples[0];
      for (i = samples.length - 1; i >= 0; i--) {
        if (samples[i].t <= start) { first = samples[i]; break; }
      }
      var inWindow = samples.filter(function (s) { return s.t > first.t; });
      if (!inWindow.length) inWindow = [first];
      var minutes = Math.max(0, (last.t - first.t) / 60000);
      var st = {
        queue: stage("queue", first, last, inWindow, minutes),
        pickup: stage("pickup", first, last, inWindow, minutes),
        seating: stage("seating", first, last, inWindow, minutes)
      };
      st.seating.split = { a: last.split.a, b: last.split.b };
      return {
        t: last.t,
        window_min: minutes,
        stages: st,
        sat_share: st.pickup.entries > 0 ? st.seating.entries / st.pickup.entries : null,
        standing_now: last.waiting_seat
      };
    }

    return { add: add, snapshot: snapshot };
  }

  function round1(x) { return Math.round(x * 10) / 10; }
  function fmtAvg(m) { return m === null || m === undefined ? "\u2014" : round1(m).toFixed(1); }

  /* ---------- drawing (pure: returns an SVG string) ---------- */

  var W = 760, H = 150, BOX_Y = 28, BOX_H = 118;
  var BOX = {
    queue: { x: 8, w: 168, name: "Queue" },
    pickup: { x: 236, w: 168, name: "Pickup" },
    seating: { x: 584, w: 168, name: "Seating" }
  };
  var STAND = { x: 436, y: 50, w: 124, h: 54 };
  var ARROW_Y = BOX_Y + 58;

  function arrow(x1, x2, entries) {
    var w = Math.min(9, Math.max(1, 1 + (entries || 0) * 0.15));
    var head = 6 + w, half = w / 2 + 3;
    return '<line x1="' + x1 + '" x2="' + (x2 - head) + '" y1="' + ARROW_Y + '" y2="' + ARROW_Y + '" class="pl-j-arrow" stroke-width="' + w.toFixed(1) + '"/>' +
           '<polygon points="' + (x2 - head) + "," + (ARROW_Y - half) + " " + x2 + "," + ARROW_Y + " " + (x2 - head) + "," + (ARROW_Y + half) + '" class="pl-j-head"/>';
  }

  function box(b, s, extra) {
    var x = b.x, y = BOX_Y, cx = x + b.w / 2;
    var out = '<rect x="' + x + '" y="' + y + '" width="' + b.w + '" height="' + BOX_H + '" rx="4" class="pl-j-box"/>';
    out += '<text x="' + cx + '" y="' + (y + 20) + '" class="pl-j-name">' + b.name + "</text>";
    out += '<text x="' + cx + '" y="' + (y + 56) + '" class="pl-j-big">' + s.people + "</text>";
    out += '<text x="' + cx + '" y="' + (y + 76) + '" class="pl-j-line">' + (s.avg_min === null || s.avg_min === undefined ? "no stay time yet" : "avg stay " + fmtAvg(s.avg_min) + " min") + "</text>";
    out += '<text x="' + cx + '" y="' + (y + 94) + '" class="pl-j-line">' + s.entries + " came in, last 15 min</text>";
    if (extra) out += '<text x="' + cx + '" y="' + (y + 111) + '" class="pl-j-line">' + extra + "</text>";
    return out;
  }

  function drawingSVG(snap) {
    var s = '<svg class="pl-journey" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Visitor journey">';
    if (!snap) {
      s += '<text x="' + W / 2 + '" y="' + (H / 2) + '" class="pl-j-line" text-anchor="middle">Waiting for the live feed</text></svg>';
      return s;
    }
    var st = snap.stages;
    s += arrow(BOX.queue.x + BOX.queue.w, BOX.pickup.x, st.queue.entries);
    if (snap.standing_now > 0) {
      s += arrow(BOX.pickup.x + BOX.pickup.w, STAND.x, st.pickup.entries);
      s += arrow(STAND.x + STAND.w, BOX.seating.x, st.seating.entries);
    } else {
      s += arrow(BOX.pickup.x + BOX.pickup.w, BOX.seating.x, st.seating.entries);
    }
    s += box(BOX.queue, st.queue);
    s += box(BOX.pickup, st.pickup);
    s += box(BOX.seating, st.seating, "A " + st.seating.split.a + " \u00b7 B " + st.seating.split.b);
    if (snap.standing_now > 0) {
      var scx = STAND.x + STAND.w / 2;
      s += '<rect x="' + STAND.x + '" y="' + STAND.y + '" width="' + STAND.w + '" height="' + STAND.h + '" rx="4" class="pl-j-box pl-j-stand"/>';
      s += '<text x="' + scx + '" y="' + (STAND.y + 20) + '" class="pl-j-name pl-j-stand-name">Standing, no seat</text>';
      s += '<text x="' + scx + '" y="' + (STAND.y + 43) + '" class="pl-j-stand-num">' + snap.standing_now + "</text>";
    }
    var sat = snap.sat_share === null ? "\u2014" : Math.round(snap.sat_share * 100) + "%";
    s += '<text x="' + BOX.seating.x + '" y="' + (BOX_Y - 10) + '" class="pl-j-line">' + sat + " of drink buyers sat down</text>";
    return s + "</svg>";
  }

  function esc(t) {
    return String(t).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  /* ---------- mounting ---------- */

  function mount(root, options) {
    var bus = options && options.bus;
    var journey = create();
    var dirty = false, scheduled = false, lastDraw = 0;
    var raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;

    root.innerHTML = '<div class="pl-journey-wrap"><p class="pl-journey-say">Lancar builds this from zone counts and does not identify or follow anyone.</p><div class="pl-journey-svg"></div></div>';
    var host = root.querySelector(".pl-journey-svg");

    function draw() { host.innerHTML = drawingSVG(journey.snapshot()); }
    function frame(now) {
      scheduled = false;
      if (!dirty) return;
      if (now - lastDraw < REDRAW_MS) { scheduled = true; raf(frame); return; }
      dirty = false;
      lastDraw = now;
      draw();
    }
    function onMessage(msg) {
      journey.add(msg);
      dirty = true;
      if (!scheduled && raf) { scheduled = true; raf(frame); }
    }

    if (bus && typeof bus.subscribe === "function") bus.subscribe("zone-state", onMessage);
    draw();

    return {
      destroy: function () {
        if (bus && typeof bus.unsubscribe === "function") bus.unsubscribe("zone-state", onMessage);
        root.innerHTML = "";
      }
    };
  }

  g.LancarJourney = { create: create, drawingSVG: drawingSVG, mount: mount };
})(typeof window !== "undefined" ? window : globalThis);
