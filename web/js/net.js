/* LancarNet: the "How the data travels" tab. It shows which hops of the demo are simulated and which
   are real, how small the messages are, where 5G fits, and what happens to the crew alert when the
   link is slow. Nothing here states a measured 5G speed or latency: the 5G legs are simulated and the
   numbers in the what-if are assumptions. The only real leg is the push to a crew phone.
   One global: LancarNet. The DOM is touched only inside mount. */
(function (g) {
  "use strict";

  var EVERY_S = 2;          // one zone-state message every 2 simulated seconds
  var REDRAW_MS = 250;      // at most four redraws a second, however many messages arrive
  var OUTAGE_EVERY_S = 600; // the outage slider sets the length; the period stays at 10 minutes
  var STACK_BELOW_PX = 560; // narrower than this, the path stacks vertically
  var ROW_FROM_PX = 1100;   // from this width the six boxes fit in one row; in between, two rows of three
  var PRESET_ORDER = ["lane", "shared"];

  // The path. `stage` is the box it belongs to in U Mobile's enterprise 5G picture (device,
  // connectivity, network, destination). `tag` is "simulated", "real" or "this page".
  var PATH = [
    { stage: "Enterprise device", name: ["Camera and sensors"], sub: ["people counts, dirty tables,", "temperature, air-conditioning power"], tag: "simulated" },
    { stage: "5G connectivity", name: ["5G IoT gateway in the shop"], sub: ["one SIM, RedCap class, no cabling"], tag: "simulated" },
    { stage: "U Mobile network", name: ["5G network, own lane"], sub: ["a slice or private APN,", "apart from the mall\u2019s Wi-Fi"], tag: "simulated" },
    { stage: "Destination", name: ["Lancar"], sub: ["the application:", "rules, forecast, energy"], tag: "this page" },
    { stage: "Internet", name: ["Push service"], sub: ["ntfy.sh"], tag: "real" },
    { stage: "Mobile data", name: ["Crew phone"], sub: ["anywhere on the floor;", "real once a phone is linked"], tag: "real" }
  ];

  var FIT = [
    ["Sensors to gateway", "counts, temperature, power", "every 2 s", "about ten sensors on a short link inside the shop", "none: this hop is not 5G"],
    ["Gateway to Lancar", "one small message", "every 2 s", "steady, not shared with shoppers", "one RedCap-class SIM on a slice or private APN, apart from public traffic"],
    ["Lancar to crew", "an alert", "a few an hour", "seconds, anywhere on the floor", "mobile push, no shop Wi-Fi needed"],
    ["New outlet", "the whole kit", "once", "no IT cabling", "a SIM and a gateway, no fixed line to order"]
  ];

  // Wi-Fi or 5G, asked the way a connectivity check asks it. Our own reading of this shop,
  // not a measurement.
  var CHECKS = [
    ["Does it move?", "The crew phones do: across the floor and out to the walkway. The sensors do not.", "mobile data for the crew leg"],
    ["Is it outdoors or spread out?", "One indoor unit today. A kiosk or a second outlet has no network of its own.", "5G as it grows"],
    ["How many devices?", "One camera, plus temperature and power sensors in each zone: about ten devices behind one gateway, so one 5G device for the shop.", "one RedCap-class SIM"],
    ["Must delivery be predictable?", "Yes. A 30-second gap holds every alert (press Cut the feed and watch the Now tab). Mall Wi-Fi is shared with shoppers.", "a 5G slice or private APN"],
    ["How fast must it go live?", "A tenant cannot pull cable without the landlord. A SIM and a gateway need none.", "5G"]
  ];

  /* ---------- pure helpers ---------- */

  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  // Length of a string in UTF-8 bytes.
  function utf8Length(s) {
    var n = 0, i, c;
    for (i = 0; i < s.length; i++) {
      c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }
      else n += 3;
    }
    return n;
  }

  // rate(msg) -> { bytes, kbps }: the size of one message and the data rate it implies when one
  // such message leaves the shop every 2 seconds (bytes * 8 / 2 bits per second).
  function rate(msg) {
    var bytes = utf8Length(JSON.stringify(msg === undefined ? null : msg));
    return { bytes: bytes, kbps: bytes * 8 / EVERY_S / 1000 };
  }

  // Seconds in a sentence: 0.08 s, 0.5 s, 6.2 s, 14 s.
  function fmtS(x) {
    if (typeof x !== "number" || !isFinite(x) || x < 0) return "\u2014";
    var s = x < 1 ? x.toFixed(2) : x.toFixed(1);
    if (s.indexOf(".") >= 0) s = s.replace(/\.?0+$/, "");
    return s + " s";
  }
  function fmt1(x) { return (Math.round(x * 10) / 10).toFixed(1); }
  function pct(part, whole) { return whole ? Math.round(100 * part / whole) : 0; }

  // The "Last alert" line. timing = { id, seen_s, response_s, via }, via is "phone" or "screen";
  // seen_s is null when no real phone reported it.
  function alertLine(timing) {
    if (!timing || typeof timing !== "object") return "No alert yet";
    if (timing.via === "pending") {
      return timing.to ? "sent to " + timing.to + ", waiting for an answer" : "sent, waiting for an answer";
    }
    var answered = typeof timing.response_s === "number" ? "answered in " + fmtS(timing.response_s) : "answered";
    if (timing.via === "phone") {
      if (typeof timing.seen_s !== "number") return answered + " \u00b7 over a real phone";
      return "reached the phone in " + fmtS(timing.seen_s) + " \u00b7 " + answered + " \u00b7 over a real phone";
    }
    if (timing.via === "screen") return "answered on screen in " + fmtS(timing.response_s);
    return "No alert yet";
  }

  // The readout under the sliders, from link.stats().
  function readoutLines(s) {
    var out = {};
    var avg = s.sent_since_set > 0 && (s.sent_since_set - s.dropped_since_set) > 0 ? "average delay " + fmtS(s.avg_delay_s) : "no message has arrived yet";
    var dropped = s.sent_since_set > 0 ? "dropped " + pct(s.dropped_since_set, s.sent_since_set) + "% of " + s.sent_since_set + " messages, feed cuts included" : "no message sent yet";
    out.readout = avg + " \u00b7 " + dropped;
    if (s.in_outage) out.ago = "The link is down right now. Messages sent now are dropped.";
    else if (!s.delivered) out.ago = "No message has arrived yet.";
    else out.ago = "Lancar is seeing the shop as it was " + fmtS(s.last_delay_s) + " ago.";
    return out;
  }

  /* ---------- the path drawing ---------- */

  function arrow(x1, y1, x2, y2, cls) {
    var ux = x2 > x1 ? 1 : (x2 < x1 ? -1 : 0), uy = y2 > y1 ? 1 : (y2 < y1 ? -1 : 0);
    var bx = x2 - ux * 6, by = y2 - uy * 6;
    var head = x2 + "," + y2 + " " + (bx - uy * 3.5) + "," + (by - ux * 3.5) + " " + (bx + uy * 3.5) + "," + (by + ux * 3.5);
    return '<line class="' + cls + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + bx + '" y2="' + by + '"/>' +
           '<polygon class="' + cls + ' nt-head" points="' + head + '"/>';
  }

  function tagSVG(x, y, text) {
    var cls = text === "simulated" ? "tag tag-sim nt-tagtext" : "tag nt-tagtext";
    var bg = text === "simulated" ? "nt-tagbg nt-tagbg-sim" : (text === "real" ? "nt-tagbg" : "nt-tagbg nt-tagbg-plain");
    var w = Math.round(16 + text.length * 6.8);
    return '<rect class="' + bg + '" x="' + x + '" y="' + y + '" width="' + w + '" height="17" rx="3"/>' +
           '<text class="' + cls + '" x="' + (x + 8) + '" y="' + (y + 12) + '">' + esc(text) + "</text>";
  }

  // One box. (x, y) is the top-left corner; the content is centred vertically in `h`.
  function boxSVG(item, x, y, w, h) {
    var i, html = '<rect class="nt-box" x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" rx="4"/>';
    var content = 15 + 16 * item.name.length + 4 + 14 * item.sub.length + 8 + 17;
    var cy = y + Math.round((h - content) / 2) + 10;
    html += '<text class="nt-stage" x="' + (x + 12) + '" y="' + cy + '">' + esc(item.stage) + "</text>";
    cy += 17;
    for (i = 0; i < item.name.length; i++, cy += 16) {
      html += '<text class="nt-name" x="' + (x + 12) + '" y="' + cy + '">' + esc(item.name[i]) + "</text>";
    }
    cy += 4;
    for (i = 0; i < item.sub.length; i++, cy += 14) {
      html += '<text class="nt-desc" x="' + (x + 12) + '" y="' + cy + '">' + esc(item.sub[i]) + "</text>";
    }
    html += tagSVG(x + 12, cy - 10, item.tag);
    return html;
  }

  // pathSVG(layout) -> inline SVG of the six boxes, the arrows between them, and the thin
  // "On it" arrow from the crew phone back to Lancar. layout: true = one column, false = one row,
  // "wrap" = two rows of three (the shop and the network above, Lancar and the crew below).
  function pathSVG(vertical) {
    var maxContent = 0, i;
    for (i = 0; i < PATH.length; i++) maxContent = Math.max(maxContent, 15 + 16 * PATH[i].name.length + 4 + 14 * PATH[i].sub.length + 25);
    var H = maxContent + 26; // the same height for every box
    var html = "";
    if (vertical === "wrap") {
      var bw3 = 224, gap3 = 24, rowGap = 34, pos = [];
      for (i = 0; i < PATH.length; i++) pos.push({ x: (i % 3) * (bw3 + gap3), y: i < 3 ? 0 : H + rowGap });
      for (i = 0; i < PATH.length; i++) {
        html += boxSVG(PATH[i], pos[i].x, pos[i].y, bw3, H);
        if (i % 3 < 2) html += arrow(pos[i].x + bw3 + 3, pos[i].y + H / 2, pos[i].x + bw3 + gap3 - 2, pos[i].y + H / 2, "nt-arrow");
      }
      // from the end of the first row down to the start of the second
      var midY = H + rowGap / 2, x3 = pos[2].x + bw3 / 2, x4 = pos[3].x + bw3 / 2;
      html += '<polyline class="nt-arrow" fill="none" points="' + x3 + "," + (H + 3) + " " + x3 + "," + midY + " " + x4 + "," + midY + '"/>';
      html += arrow(x4, midY, x4, H + rowGap - 2, "nt-arrow");
      var bottom = 2 * H + rowGap, lane3 = bottom + 24, p5 = pos[5].x + bw3 / 2;
      html += '<polyline class="nt-back" fill="none" points="' + p5 + "," + (bottom + 2) + " " + p5 + "," + lane3 + " " + x4 + "," + lane3 + " " + x4 + "," + (bottom + 14) + '"/>';
      html += arrow(x4, bottom + 14, x4, bottom + 3, "nt-back");
      html += '<text class="nt-back-label" text-anchor="middle" x="' + Math.round((x4 + p5) / 2) + '" y="' + (lane3 - 5) + '">On it</text>';
      html = '<svg viewBox="0 0 ' + (3 * bw3 + 2 * gap3) + " " + (lane3 + 8) + '" role="img" aria-label="Six boxes in two rows: camera and sensors, 5G gateway, 5G network, then Lancar, push service, crew phone">' + html + "</svg>";
    } else if (vertical) {
      var W = 420, bw = 300, gap = 24, y = 0, tops = [];
      for (i = 0; i < PATH.length; i++) {
        tops.push(y);
        html += boxSVG(PATH[i], 0, y, bw, H);
        if (i < PATH.length - 1) html += arrow(bw / 2, y + H + 3, bw / 2, y + H + gap - 2, "nt-arrow");
        y += H + gap;
      }
      var from = tops[5] + H / 2, to = tops[3] + H / 2;
      html += '<polyline class="nt-back" fill="none" points="' + (bw + 2) + "," + from + " 330," + from + " 330," + to + '"/>';
      html += arrow(330, to, bw + 4, to, "nt-back");
      html += '<text class="nt-back-label" x="340" y="' + Math.round((from + to) / 2 + 4) + '">On it</text>';
      html = '<svg viewBox="0 0 ' + W + " " + (y - gap) + '" role="img" aria-label="Six boxes: camera and sensors, 5G gateway, 5G network, Lancar, push service, crew phone">' + html + "</svg>";
    } else {
      var W2 = 1440, bw2 = 220, gap2 = 24, xs = [];
      for (i = 0; i < PATH.length; i++) {
        xs.push(i * (bw2 + gap2));
        html += boxSVG(PATH[i], xs[i], 0, bw2, H);
        if (i < PATH.length - 1) html += arrow(xs[i] + bw2 + 3, H / 2, xs[i] + bw2 + gap2 - 2, H / 2, "nt-arrow");
      }
      var laneY = H + 26, c5 = xs[5] + bw2 / 2, c3 = xs[3] + bw2 / 2;
      html += '<polyline class="nt-back" fill="none" points="' + c5 + "," + (H + 2) + " " + c5 + "," + laneY + " " + c3 + "," + laneY + " " + c3 + "," + (H + 14) + '"/>';
      html += arrow(c3, H + 14, c3, H + 3, "nt-back");
      html += '<text class="nt-back-label" text-anchor="middle" x="' + Math.round((c3 + c5) / 2) + '" y="' + (laneY - 5) + '">On it</text>';
      html = '<svg viewBox="0 0 ' + W2 + " " + (laneY + 8) + '" role="img" aria-label="Six boxes in a row: camera and sensors, 5G gateway, 5G network, Lancar, push service, crew phone">' + html + "</svg>";
    }
    return html;
  }

  /* ---------- the page ---------- */

  function fitTable() {
    var html = '<table class="nt-fit"><thead><tr><th>Link</th><th>What travels</th><th>How often</th><th>What it needs</th><th>5G feature</th></tr></thead><tbody>';
    FIT.forEach(function (row) {
      html += "<tr>";
      row.forEach(function (cell) { html += "<td>" + esc(cell) + "</td>"; });
      html += "</tr>";
    });
    return html + "</tbody></table>";
  }

  function checksTable() {
    var html = '<table class="nt-fit"><thead><tr><th>Question</th><th>In this shop</th><th>Points to</th></tr></thead><tbody>';
    CHECKS.forEach(function (row) {
      html += "<tr>";
      row.forEach(function (cell) { html += "<td>" + esc(cell) + "</td>"; });
      html += "</tr>";
    });
    return html + "</tbody></table>";
  }

  function sliderHTML(key, label, max, unit) {
    return '<div class="nt-slider"><label for="nt-' + key + '">' + label + ' <output data-nt="out-' + key + '" for="nt-' + key + '"></output></label>' +
           '<input id="nt-' + key + '" type="range" min="0" max="' + max + '" step="1" value="0" data-nt-slider="' + key + '" aria-label="' + label + ' in ' + unit + '"></div>';
  }

  function pageHTML(hasLink) {
    var html = '<div class="nt">';
    html += '<h2 class="nt-title">How the data travels</h2>';
    html += '<p class="nt-say">Counts and sensor readings leave the shop as small messages. No video and no faces leave the shop.</p>';

    html += '<h3 class="nt-sub">The path</h3><div class="nt-path" data-nt="path"></div>';

    html += '<h3 class="nt-sub">Live numbers</h3><table class="nt-live"><tbody>';
    html += '<tr><th>Messages received</th><td><span data-nt="received">0</span> <span class="nt-mute">since this page opened, one every 2 simulated seconds</span></td></tr>';
    html += '<tr><th>Size of one message</th><td><span data-nt="size">waiting for the first message</span>' +
            '<div class="nt-mute">At one message every 2 s that is <span data-nt="kbps">\u2014</span> kbit/s in a real shop. A sensor-class 5G link (RedCap) is enough for that.</div></td></tr>';
    if (hasLink) {
      html += '<tr><th>Link delay now</th><td><span data-nt="delay">waiting for the first message</span> <span class="nt-mute">simulated link</span></td></tr>';
      html += '<tr><th>Messages dropped</th><td><span data-nt="dropped">\u2014</span> <span class="nt-mute">by the simulated link, feed cuts included</span></td></tr>';
    }
    html += '<tr><th>Last alert</th><td><span data-nt="alert">No alert yet</span></td></tr>';
    html += "</tbody></table>";

    html += '<h3 class="nt-sub">Where 5G fits</h3>' + fitTable();
    html += '<p class="note">The 5G legs are simulated in this demo. The alert to a linked phone is real.</p>';

    html += '<h3 class="nt-sub">Wi-Fi or 5G? Five questions</h3>' + checksTable();
    html += '<p class="note">This is our reading of this shop, with nothing measured, and the fourth question decides it.</p>';

    if (hasLink) {
      html += '<h3 class="nt-sub">Try a slower link</h3><div class="nt-whatif">';
      html += '<div class="nt-presets" role="group" aria-label="Link preset">';
      PRESET_ORDER.forEach(function (k) {
        html += '<button type="button" class="btn" data-nt-preset="' + k + '">' + esc(PRESET_LABEL(k)) + "</button>";
      });
      html += "</div>";
      html += '<div class="nt-sliders">';
      html += sliderHTML("delay", "Delay, at least", 30, "seconds");
      html += sliderHTML("loss", "Loss", 30, "percent");
      html += sliderHTML("outage", "Outage length", 180, "seconds");
      html += "</div>";
      html += '<p class="note">These numbers are assumptions you can change, not measurements.</p>';
      html += '<p class="nt-readout" data-nt="readout"></p><p class="nt-readout" data-nt="ago"></p>';
      html += '<p class="nt-say">A late or missing message means the alert goes out later. Change a slider and look at the Now tab: readings turn late, then unknown.</p>';
      html += "</div>";
    }
    return html + "</div>";
  }

  function PRESET_LABEL(key) { return key === "shared" ? "Shared Wi-Fi at a busy hour" : "Own 5G lane"; }

  function mount(root, opts) {
    opts = opts || {};
    var bus = opts.bus, link = opts.link;
    var presets = (g.LancarLink && g.LancarLink.PRESETS) || null;
    var state = { received: 0, rate: null, timing: null };
    var els = {}, timer = null, vertical = null;

    root.innerHTML = pageHTML(!!link);
    var host = root.querySelector(".nt");
    Array.prototype.forEach.call(host.querySelectorAll("[data-nt]"), function (n) { els[n.getAttribute("data-nt")] = n; });

    function setText(name, text) { if (els[name]) els[name].textContent = text; }

    // The drawing is rebuilt only when the width crosses the stacking point, never per message.
    function drawPath() {
      var w = root.clientWidth; // 0 while the tab is hidden: keep what is drawn, or start with two rows
      if (!w && vertical !== null) return;
      var v = !w ? "wrap" : w < STACK_BELOW_PX ? true : w < ROW_FROM_PX ? "wrap" : false;
      if (v === vertical) return;
      vertical = v;
      els.path.innerHTML = pathSVG(v);
    }

    function flush() {
      timer = null;
      drawPath();
      setText("received", String(state.received));
      if (state.rate) {
        setText("size", state.rate.bytes + " bytes");
        setText("kbps", fmt1(state.rate.kbps));
      }
      setText("alert", alertLine(state.timing));
      if (link) {
        var s = link.stats();
        setText("delay", s.delivered ? fmtS(s.last_delay_s) : "waiting for the first message");
        setText("dropped", s.dropped + " of " + s.sent);
        var lines = readoutLines(s);
        setText("readout", lines.readout);
        setText("ago", lines.ago);
      }
    }

    // Messages arrive up to 30 times a second; the text is refreshed at most four times a second.
    function schedule() { if (timer === null) timer = g.setTimeout(flush, REDRAW_MS); }

    function syncControls() {
      if (!link) return;
      var cfg = link.config();
      setText("out-delay", cfg.delay_s + " s");
      setText("out-loss", Math.round(cfg.loss * 100) + "%");
      setText("out-outage", cfg.outage_len_s ? cfg.outage_len_s + " s" : "off");
      if (els["in-delay"]) { els["in-delay"].value = String(Math.round(cfg.delay_s)); }
      if (els["in-loss"]) { els["in-loss"].value = String(Math.round(cfg.loss * 100)); }
      if (els["in-outage"]) { els["in-outage"].value = String(Math.round(cfg.outage_len_s)); }
      Array.prototype.forEach.call(host.querySelectorAll("[data-nt-preset]"), function (b) {
        var p = presets && presets[b.getAttribute("data-nt-preset")];
        var active = !!p && link.matches(p);
        b.className = active ? "btn active" : "btn";
        b.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }

    function onInput(ev) {
      var input = ev.target;
      var key = input && input.dataset ? input.dataset.ntSlider : null;
      if (!key || !link) return;
      var v = Number(input.value);
      if (key === "delay") link.set({ delay_s: v, jitter_s: 0 });
      else if (key === "loss") link.set({ loss: v / 100 });
      else if (key === "outage") link.set({ outage_len_s: v, outage_every_s: v > 0 ? OUTAGE_EVERY_S : 0 });
      syncControls();
      flush();
    }

    function onClick(ev) {
      var t = ev.target;
      while (t && t !== host && !(t.dataset && t.dataset.ntPreset)) t = t.parentNode;
      if (!t || t === host || !link) return;
      var p = presets && presets[t.dataset.ntPreset];
      if (!p) return;
      link.set(p);
      syncControls();
      flush();
    }

    function onZoneState(msg) {
      state.received++;
      state.rate = rate(msg);
      schedule();
    }
    function onAlert(a) {
      state.timing = { via: "pending", to: a && a.to };
      schedule();
    }
    function onTiming(t) {
      state.timing = t;
      schedule();
    }
    function onResize() { drawPath(); }

    // Register the slider inputs by their data attribute.
    Array.prototype.forEach.call(host.querySelectorAll("[data-nt-slider]"), function (n) { els["in-" + n.getAttribute("data-nt-slider")] = n; });

    drawPath();
    if (link) { syncControls(); flush(); } else { flush(); }
    if (bus && typeof bus.subscribe === "function") {
      bus.subscribe("zone-state", onZoneState);
      bus.subscribe("alert", onAlert);
      bus.subscribe("alert-timing", onTiming);
    }
    host.addEventListener("input", onInput);
    host.addEventListener("click", onClick);
    if (g.addEventListener) g.addEventListener("resize", onResize);

    return {
      destroy: function () {
        if (timer !== null) g.clearTimeout(timer);
        if (g.removeEventListener) g.removeEventListener("resize", onResize);
        host.removeEventListener("input", onInput);
        host.removeEventListener("click", onClick);
        if (bus && typeof bus.unsubscribe === "function") {
          bus.unsubscribe("zone-state", onZoneState);
          bus.unsubscribe("alert", onAlert);
          bus.unsubscribe("alert-timing", onTiming);
        }
        root.innerHTML = "";
      }
    };
  }

  g.LancarNet = { rate: rate, alertLine: alertLine, readoutLines: readoutLines, pathSVG: pathSVG, fmtS: fmtS, mount: mount };
})(typeof window !== "undefined" ? window : globalThis);
