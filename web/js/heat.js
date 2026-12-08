/* Space-use heatmap: the last 2 hours in 5-minute buckets, one row per zone.
   One global: LancarHeat. create() is pure; mount() redraws at most 4 times a second. */
(function (g) {
  "use strict";

  var BUCKET_MS = 5 * 60 * 1000;
  var COLS = 24;
  var ROWS = [
    { id: "queue", name: "Queue" },
    { id: "pickup", name: "Pickup" },
    { id: "seat_a", name: "Seating A" },
    { id: "seat_b", name: "Seating B" }
  ];
  var TABLES = { seat_a: 6, seat_b: 5 }; // tables per seating zone
  var QUEUE_ROOM = 8, PICKUP_ROOM = 10;
  var REDRAW_MS = 250;
  var DIRTY_MARK = 0.4;

  function zoneMap(msg) {
    var m = {};
    ((msg && msg.zones) || []).forEach(function (z) { if (z && z.id) m[z.id] = z; });
    return m;
  }

  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  // Use and dirty share for each zone in one message.
  function measures(msg) {
    var z = zoneMap(msg), out = {}, tables, used;
    if (z.queue) out.queue = { use: clamp01((z.queue.people || 0) / QUEUE_ROOM), over: (z.queue.people || 0) / QUEUE_ROOM };
    if (z.pickup) out.pickup = { use: clamp01((z.pickup.people || 0) / PICKUP_ROOM) };
    ["seat_a", "seat_b"].forEach(function (id) {
      var s = z[id];
      if (!s) return;
      tables = TABLES[id];
      // A closed zone reports no free tables; count only the people still sitting there.
      used = s.open === false ? (s.people || 0) : tables - (s.tables_free || 0) - (s.dirty_tables || 0);
      out[id] = { use: clamp01(used / tables), dirty: clamp01((s.dirty_tables || 0) / tables) };
    });
    return out;
  }

  // Five steps from white (0) to the accent colour (4).
  function step(use) {
    if (use === null || use === undefined || isNaN(use)) return 0;
    return Math.min(4, Math.floor(clamp01(use) * 5));
  }

  /* ---------- pure ---------- */

  function create() {
    var buckets = {}; // bucket key -> { key, start, n, sum: { zone: { field: total } } }
    var latest = null;

    function add(msg) {
      if (!msg || !msg.t) return;
      var t = Date.parse(msg.t);
      if (isNaN(t)) return;
      var key = Math.floor(t / BUCKET_MS);
      var b = buckets[key];
      if (!b) b = buckets[key] = { key: key, start: key * BUCKET_MS, n: 0, sum: {} };
      var m = measures(msg), id, field;
      b.n++;
      for (id in m) {
        b.sum[id] = b.sum[id] || {};
        for (field in m[id]) b.sum[id][field] = (b.sum[id][field] || 0) + m[id][field];
      }
      latest = latest === null ? key : Math.max(latest, key);
      var k;
      for (k in buckets) if (Number(k) < latest - (COLS - 1)) delete buckets[k];
    }

    // Oldest on the left, newest on the right. Buckets with no message are empty.
    function bucketsOut() {
      var out = [], i, k, b, id;
      var end = latest === null ? null : latest;
      for (i = 0; i < COLS; i++) {
        var key = end === null ? null : end - (COLS - 1) + i;
        b = key === null ? null : buckets[key];
        if (!b) { out.push({ key: key, start: key === null ? null : key * BUCKET_MS, samples: 0, zones: {} }); continue; }
        var zones = {};
        for (id in b.sum) {
          zones[id] = {};
          for (var f in b.sum[id]) zones[id][f] = b.sum[id][f] / b.n;
        }
        out.push({ key: b.key, start: b.start, samples: b.n, zones: zones });
      }
      return out;
    }

    return { add: add, buckets: bucketsOut };
  }

  // Mean use of one zone over the given buckets (those that have data for it).
  function meanUse(list, zone) {
    var sum = 0, weight = 0;
    (list || []).forEach(function (b) {
      var z = b.zones && b.zones[zone];
      if (!z || typeof z.use !== "number") return;
      var w = b.samples || 1;
      sum += z.use * w;
      weight += w;
    });
    return weight ? sum / weight : null;
  }

  // Share of buckets in which the zone's dirty share reached the mark.
  function dirtyShare(list, zone) {
    var hit = 0, total = 0;
    (list || []).forEach(function (b) {
      var z = b.zones && b.zones[zone];
      if (!z || typeof z.dirty !== "number") return;
      total++;
      if (z.dirty >= DIRTY_MARK) hit++;
    });
    return total ? hit / total : 0;
  }

  // The two sentences under the grid, one per seating zone.
  function sayings(list) {
    var hour = (list || []).slice(-12);
    var useA = meanUse(hour, "seat_a"), useB = meanUse(hour, "seat_b");
    var out = [];
    function line(id, name, mine, other) {
      if (mine === null) return;
      var pct = Math.round(mine * 100);
      var text = name + " was " + pct + "% used in the last hour.";
      if (mine < 0.2 && other !== null && other < 0.7) text += " It could be closed and its air-conditioning set to eco.";
      out.push(text);
    }
    line("seat_a", "Seating A", useA, useB);
    line("seat_b", "Seating B", useB, useA);
    return out;
  }

  // Shop-local "12:05" for a bucket start. Offset comes from the feed timestamp (+08:00).
  function offsetMinutes(msg) {
    var m = msg && typeof msg.t === "string" && /([+-])(\d\d):(\d\d)$/.exec(msg.t);
    if (!m) return 480;
    var v = Number(m[2]) * 60 + Number(m[3]);
    return m[1] === "-" ? -v : v;
  }
  function timeLabel(startMs, offset) {
    var d = new Date(startMs + offset * 60000);
    return (d.getUTCHours() < 10 ? "0" : "") + d.getUTCHours() + ":" + (d.getUTCMinutes() < 10 ? "0" : "") + d.getUTCMinutes();
  }

  /* ---------- drawing (pure: returns an SVG string) ---------- */

  var CW = 20, CH = 20, GAP = 2, PITCH = CW + GAP, LEFT = 76, TOP = 4, LABEL_H = 18;
  var TIME_W = 34; // upper bound for "00:00" at the 11px .pl-heat-timelab size; no DOM here to measure

  function gridSVG(list, offset) {
    var W = LEFT + COLS * PITCH + 2, H = TOP + ROWS.length * PITCH + LABEL_H;
    var s = '<svg class="pl-heat-grid" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Zone use over the last two hours">';
    var r, c;
    for (r = 0; r < ROWS.length; r++) {
      var y = TOP + r * PITCH;
      s += '<text x="0" y="' + (y + CH / 2 + 4) + '" class="pl-heat-rowlab">' + ROWS[r].name + "</text>";
      for (c = 0; c < COLS; c++) {
        var x = LEFT + c * PITCH;
        var b = list[c];
        var z = b && b.zones && b.zones[ROWS[r].id];
        var k = z ? step(z.use) : 0;
        s += '<rect x="' + x + '" y="' + y + '" width="' + CW + '" height="' + CH + '" class="pl-heat-cell' + (z ? "" : " pl-heat-empty") + '"' +
             (z ? ' fill-opacity="' + (k / 4).toFixed(2) + '"' : "") + "/>"; // an unused zone is clear, not full
        if (z && typeof z.dirty === "number" && z.dirty >= DIRTY_MARK) {
          s += '<polygon points="' + (x + CW - 7) + "," + y + " " + (x + CW) + "," + y + " " + (x + CW) + "," + (y + 7) + '" class="pl-heat-dirty"/>';
        }
        if (z && z.over > 1) s += '<rect x="' + (x - 1.5) + '" y="' + (y - 1.5) + '" width="' + (CW + 3) + '" height="' + (CH + 3) + '" class="pl-heat-over"/>';
      }
    }
    // the end of the last bucket, so the newest column reads correctly
    var last = list[COLS - 1];
    var endLeft = last && last.start !== null ? W - TIME_W : W;
    var right = -Infinity;
    for (c = 0; c < COLS; c += 6) {
      var bx = list[c], lx = LEFT + c * PITCH;
      if (!bx || bx.start === null) continue;
      if (lx < right + 4 || lx + TIME_W + 4 > endLeft) continue; // would touch a neighbour: drop it
      s += '<text x="' + lx + '" y="' + (H - 4) + '" class="pl-heat-timelab" text-anchor="start">' + timeLabel(bx.start, offset) + "</text>";
      right = lx + TIME_W;
    }
    if (last && last.start !== null) {
      s += '<text x="' + W + '" y="' + (H - 4) + '" class="pl-heat-timelab" text-anchor="end">' + timeLabel(last.start + BUCKET_MS, offset) + "</text>";
    }
    return s + "</svg>";
  }

  /* ---------- mounting ---------- */

  function mount(root, options) {
    var bus = options && options.bus;
    var heat = create();
    var latest = null;
    var dirty = false, scheduled = false, lastDraw = 0;
    var raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;

    root.innerHTML = '<div class="pl-heat"><div class="pl-heat-svg"></div>' +
      '<div class="pl-heat-legend">' +
      '<span class="pl-heat-legend-title">share of the zone in use, 5-minute average</span>' +
      '<span class="pl-heat-swatches">' + [0, 0.25, 0.5, 0.75, 1].map(function (o) {
        return '<svg class="pl-heat-sw" viewBox="0 0 20 20" aria-hidden="true"><rect width="20" height="20" fill="var(--accent)" fill-opacity="' + o + '"/></svg>';
      }).join("") + "<span>0 to 100%</span></span>" +
      '<span><i class="pl-heat-mark"></i>40% or more of the tables are dirty and waiting to be cleaned</span>' +
      '<span><i class="pl-heat-ring"></i>queue over its 8 places</span>' +
      "</div>" +
      '<div class="pl-heat-say note"></div></div>';
    var svgHost = root.querySelector(".pl-heat-svg");
    var say = root.querySelector(".pl-heat-say");

    function draw() {
      var list = heat.buckets();
      svgHost.innerHTML = gridSVG(list, offsetMinutes(latest));
      var lines = sayings(list);
      say.innerHTML = lines.map(function (l) { return "<p>" + l + "</p>"; }).join("");
      say.style.display = lines.length ? "" : "none";
    }

    function frame(now) {
      scheduled = false;
      if (!dirty) return;
      if (now - lastDraw < REDRAW_MS) { scheduled = true; raf(frame); return; }
      dirty = false;
      lastDraw = now;
      draw();
    }

    function onMessage(msg) {
      heat.add(msg);
      latest = msg;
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

  g.LancarHeat = {
    create: create,
    step: step,
    measures: measures,
    meanUse: meanUse,
    dirtyShare: dirtyShare,
    sayings: sayings,
    timeLabel: timeLabel,
    gridSVG: gridSVG,
    mount: mount
  };
})(typeof window !== "undefined" ? window : globalThis);
