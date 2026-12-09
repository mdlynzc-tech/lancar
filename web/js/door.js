/* Door screen: what a customer sees at the entrance. One global: LancarDoor.
   advise() is pure; mount() reads the live feed and redraws at most 4 times a second. */
(function (g) {
  "use strict";

  var ZONE_NAMES = { queue: "Queue", pickup: "Pickup", seat_a: "Seating A", seat_b: "Seating B" };
  var REDRAW_MS = 250;

  function zoneMap(msg) {
    var m = {};
    ((msg && msg.zones) || []).forEach(function (z) { if (z && z.id) m[z.id] = z; });
    return m;
  }

  function tablesText(n) { return n + (n === 1 ? " clean table" : " clean tables"); }
  function minutesText(n) { return n + (n === 1 ? " minute" : " minutes"); }

  /* ---------- pure ---------- */

  function advise(msg) {
    if (!msg || !msg.zones || !msg.zones.length) return null;
    var z = zoneMap(msg);
    var q = z.queue || {}, p = z.pickup || {}, a = z.seat_a || {}, b = z.seat_b || {};
    var people = q.people || 0;
    var orderWait = Math.ceil(people * 1.0);
    var drinkWait = Math.max(1, (p.drinks_waiting || 0) - (p.ready_app || 0)); // a finished app drink on the shelf is not in anyone's way
    var freeA = a.tables_free || 0, freeB = b.tables_free || 0;
    var free = freeA + freeB;
    var waitingSeat = p.waiting_seat || 0;
    var headline, tone, lines = [];

    if (free >= 3) {
      tone = "ok";
      headline = "Tables free";
      if (freeA === freeB) lines.push("Seating A and Seating B each have " + tablesText(freeA));
      else lines.push((freeA > freeB ? "Seating A" : "Seating B") + " has " + tablesText(Math.max(freeA, freeB)));
    } else if (free >= 1) {
      tone = "busy";
      headline = free + (free === 1 ? " table left" : " tables left");
      if (freeA > 0 && freeB > 0) lines.push("Seating A has " + freeA + ", Seating B has " + freeB);
      else lines.push((freeA > 0 ? "Seating A" : "Seating B") + " has " + tablesText(free));
    } else {
      tone = "full";
      headline = "No table right now";
      lines.push("Takeaway is ready in about " + minutesText(orderWait + drinkWait));
      if (waitingSeat > 0) lines.push(waitingSeat + (waitingSeat === 1 ? " person is" : " people are") + " waiting for a table");
    }
    lines.push((orderWait < 1 ? "No wait to order" : "Order in about " + minutesText(orderWait)) + ", drink about " + minutesText(Math.max(1, drinkWait)) + " after");

    return {
      headline: headline,
      lines: lines,
      tone: tone,
      order_wait: orderWait,
      drink_wait: drinkWait,
      tables_free: free
    };
  }

  // What the screen says when Lancar cannot see the tables: it never sends a customer to a zone
  // on an old count.
  function adviseBlind(msg) {
    var last = updatedText(msg);
    return {
      headline: "Checking the tables",
      lines: ["Please ask at the counter for a seat", last ? "Last count at " + last : "No count yet"],
      tone: "busy"
    };
  }

  // "12:31" from the feed timestamp, whatever the browser's time zone.
  function updatedText(msg) {
    var m = msg && typeof msg.t === "string" && /^(\d{4})-\d\d-\d\dT(\d\d:\d\d)/.exec(msg.t);
    return m ? m[2] : "";
  }

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  /* ---------- mounting ---------- */

  function mount(root, options) {
    var opts = options || {};
    var bus = opts.bus;
    var latest = null;
    var dirty = false, scheduled = false, lastDraw = 0;
    var heardMessage = false;
    var blind = false;
    var idleTimer = null;
    var raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame : null;

    root.innerHTML = '<div class="pl-door"><div class="pl-door-headline">' + esc(opts.waiting || "Waiting for the live feed") + "</div></div>";

    if (opts.idle && typeof setTimeout === "function") {
      idleTimer = setTimeout(function () {
        if (!heardMessage) {
          root.innerHTML = '<div class="pl-door"><div class="pl-door-wait">' + esc(opts.idle) + "</div></div>";
        }
      }, opts.idleMs || 3000);
    }

    function draw() {
      var adv = blind && latest ? adviseBlind(latest) : advise(latest);
      if (!adv) return;
      var html = '<div class="pl-door pl-tone-' + adv.tone + '">';
      html += '<div class="pl-door-headline">' + esc(adv.headline) + "</div>";
      html += '<ul class="pl-door-lines">';
      adv.lines.forEach(function (l) { html += "<li>" + esc(l) + "</li>"; });
      html += "</ul>";
      html += '<div class="pl-door-foot"><span class="pl-door-updated">updated ' + esc(updatedText(latest)) + "</span>" +
              '<span class="tag tag-sim">simulated</span></div>';
      html += "</div>";
      root.innerHTML = html;
    }

    function frame(now) {
      scheduled = false;
      if (!dirty) return;
      if (now - lastDraw < REDRAW_MS) {
        scheduled = true;
        raf(frame);
        return;
      }
      dirty = false;
      lastDraw = now;
      draw();
    }

    function onMessage(msg) {
      heardMessage = true;
      latest = msg;
      dirty = true;
      if (!scheduled && raf) {
        scheduled = true;
        raf(frame);
      }
    }

    function onHealth(h) {
      var next = !!(h && h.blind);
      if (next === blind) return;
      blind = next;
      dirty = true;
      if (!scheduled && raf) { scheduled = true; raf(frame); }
    }

    if (bus && typeof bus.subscribe === "function") {
      bus.subscribe("zone-state", onMessage);
      bus.subscribe("feed-health", onHealth);
    }

    return {
      destroy: function () {
        if (idleTimer) clearTimeout(idleTimer);
        if (bus && typeof bus.unsubscribe === "function") {
          bus.unsubscribe("zone-state", onMessage);
          bus.unsubscribe("feed-health", onHealth);
        }
        root.innerHTML = "";
      }
    };
  }

  g.LancarDoor = { advise: advise, adviseBlind: adviseBlind, updatedText: updatedText, mount: mount };
})(typeof window !== "undefined" ? window : globalThis);
