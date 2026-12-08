/* LancarDash: the Lancar dashboard. Zone cards, time-to-spill, the alert log, the on-screen crew
   phone and the link to a real phone. Everything here reads zone-state messages only; the decision
   itself lives in rules.js so the headless runs use the same code. */
window.LancarDash = (function () {
  "use strict";

  var QUEUE_ROOM = 8;        // person 9 onward is spilling into the walkway
  var TREND_STEPS = 150;     // trend window: 5 simulated minutes
  var WARMUP_S = 10 * 60;    // no forecast from the first minutes after opening
  var HORIZON_MIN = 30;      // only show a time-to-spill that is this close
  var AUTO_ANSWER_S = 12;    // with nobody at the controls, the on-screen phone answers by itself after this long

  var ZONE_TITLE = { queue: "Queue", pickup: "Pickup", seat_a: "Seating A", seat_b: "Seating B" };
  var SEAT_ZONES = ["seat_a", "seat_b"];
  var STATUS_TEXT = { waiting: "waiting", on_it: "on it", missed: "no answer in 30 s, passed on", resolved: "no longer needed" };

  function clock(t) { return t.slice(11, 19); }
  function byId(list) { var o = {}; for (var i = 0; i < list.length; i++) o[list[i].id] = list[i]; return o; }
  function secs(x) { return x < 10 ? x.toFixed(1) + " s" : Math.round(x) + " s"; }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // Least-squares slope (units per simulated minute) over the sampled window.
  function slope(samples, key) {
    var n = samples.length;
    if (n < TREND_STEPS) return 0;
    var t0 = samples[0].s, sx = 0, sy = 0, sxy = 0, sxx = 0;
    for (var i = 0; i < n; i++) {
      var x = (samples[i].s - t0) / 60, y = samples[i][key];
      sx += x; sy += y; sxy += x * y; sxx += x * x;
    }
    var denom = n * sxx - sx * sx;
    return denom ? (n * sxy - sx * sy) / denom : 0;
  }

  function create(opts) {
    var bus = opts.bus, sim = opts.sim, root = opts.root;
    var rules = LancarRules.create({ crew: opts.crew });
    root.innerHTML = template();

    var q = function (sel) { return root.querySelector(sel); };
    var refs = {
      live: q("#d-live"), cards: q("#d-cards"), logBody: q("#d-log-body"), logEmpty: q("#d-log-empty"),
      phone: q("#d-phone"), link: q("#d-link")
    };

    // ---------- zone cards ----------
    var cards = {};
    var cardHtml = "";
    ["queue", "pickup", "seat_a", "seat_b"].forEach(function (id) {
      cardHtml += '<div class="card" id="card-' + id + '">' +
        '<div class="card-top"><span class="card-title">' + ZONE_TITLE[id] + '</span>' +
        '<span class="pill pill-ok" data-ref="status">ok</span></div>' +
        '<div class="big"><span class="num" data-ref="people">0</span><span class="unit">people</span></div>' +
        '<div class="kv" data-ref="key"></div>' +
        (id === "queue" ? '<div class="tts">Spills into the walkway in <b data-ref="tts">—</b></div>' : "") +
        '</div>';
    });
    cardHtml += '<div class="card card-wide" id="card-seating">' +
      '<div class="card-top"><span class="card-title">Seating A + B</span><span class="pill pill-ok" data-ref="status">ok</span></div>' +
      '<div class="big"><span class="num" data-ref="free">11</span><span class="unit">clean tables free</span></div>' +
      '<div class="kv" data-ref="key"></div>' +
      '<div class="tts">No clean table left in <b data-ref="tts">—</b></div>' +
      '</div>';
    refs.cards.innerHTML = cardHtml;
    ["queue", "pickup", "seat_a", "seat_b", "seating"].forEach(function (id) {
      var r = {};
      q("#card-" + id).querySelectorAll("[data-ref]").forEach(function (n) { r[n.getAttribute("data-ref")] = n; });
      cards[id] = r;
    });

    // ---------- tabs ----------
    root.querySelectorAll("[data-tab]").forEach(function (b) {
      b.addEventListener("click", function () {
        var which = b.getAttribute("data-tab");
        root.querySelectorAll("[data-tab]").forEach(function (x) { x.classList.toggle("active", x === b); });
        root.querySelectorAll("[data-pane]").forEach(function (p) { p.hidden = p.getAttribute("data-pane") !== which; });
      });
    });

    var latest = null, firstS = null, samples = [], records = [], byAlertId = {};
    var renderQueued = false;
    var push = null;
    var humanTapped = false;
    var phoneHeard = false;   // a linked phone has answered at least once
    var teamPhone = false;    // the team's own phone is linked: a person is always at the controls

    // Counts the real seconds each alert has waited. With nobody at the controls (no tap yet and
    // no phone that has answered) the on-screen phone answers by itself, so a first-time visitor
    // still sees the whole loop, even after pressing "Use a real phone" with no phone; the log says so.
    window.setInterval(function () {
      waitingRecords().forEach(function (r) {
        var waited = (Date.now() - r.sent_ms) / 1000;
        var node = refs.phone.querySelector('[data-wait="' + r.alert.id + '"]');
        if (node) node.textContent = "waiting " + Math.round(waited) + " s · passes to the next person at " + LancarRules.MISS_AFTER_S + " s";
        if (!humanTapped && !phoneHeard && !teamPhone && waited >= AUTO_ANSWER_S) answer({ id: r.alert.id, by: r.alert.to, status: "on_it", t: sim.state().t }, "auto");
      });
    }, 500);

    // ---------- derived numbers ----------

    function derive(msg) {
      var z = byId(msg.zones);
      return { z: z, standing: z.pickup.waiting_seat, freeTotal: z.seat_a.tables_free + z.seat_b.tables_free };
    }

    function timeToSpill(d, now) {
      var out = { queue: "—", seating: "—" };
      if (d.z.queue.people > QUEUE_ROOM) out.queue = "now";
      if (d.freeTotal <= 0) out.seating = "now";
      if (now - firstS < WARMUP_S) return out;
      var qSlope = slope(samples, "q"), fSlope = slope(samples, "f"), m;
      if (out.queue === "—" && qSlope > 0.2) {
        m = Math.ceil((QUEUE_ROOM + 1 - d.z.queue.people) / qSlope);
        if (m <= HORIZON_MIN) out.queue = "≈ " + m + " min";
      }
      if (out.seating === "—" && fSlope < -0.2) {
        m = Math.ceil(d.freeTotal / -fSlope);
        if (m <= HORIZON_MIN) out.seating = "≈ " + m + " min";
      }
      return out;
    }

    function statusOf(id, d) {
      if (id === "queue") return d.z.queue.people > QUEUE_ROOM ? "spill" : d.z.queue.people >= 6 ? "busy" : "ok";
      if (id === "pickup") return d.z.pickup.drinks_waiting >= 8 ? "spill" : d.z.pickup.drinks_waiting >= 4 ? "busy" : "ok";
      if (id === "seating") return d.freeTotal === 0 && d.standing > 0 ? "spill" : d.freeTotal <= 2 ? "busy" : "ok";
      var zone = d.z[id];
      if (zone.open === false) return "closed";
      if (zone.tables_free === 0 && zone.dirty_tables >= 3) return "spill";
      return zone.tables_free <= 1 ? "busy" : "ok";
    }

    // ---------- rendering (at most once per animation frame) ----------

    function scheduleRender() {
      if (renderQueued) return;
      renderQueued = true;
      requestAnimationFrame(function () { renderQueued = false; render(); });
    }

    function setPill(r, status) {
      r.status.textContent = status === "spill" ? "act now" : status;
      if (status === "closed") { r.status.className = "pill"; return; }
      r.status.className = "pill pill-" + status;
    }

    function render() {
      if (!latest) return;
      var d = derive(latest), tts = timeToSpill(d, LancarRules.seconds(latest.t));
      refs.live.textContent = "live · " + clock(latest.t) + " · " + latest.outlet + " · source: " + latest.source;

      cards.queue.people.textContent = d.z.queue.people;
      cards.queue.key.textContent = "average wait so far " + Math.round(d.z.queue.dwell_s / 6) / 10 + " min · room for " + QUEUE_ROOM;
      cards.queue.tts.textContent = tts.queue;
      setPill(cards.queue, statusOf("queue", d));

      cards.pickup.people.textContent = d.z.pickup.people;
      cards.pickup.key.textContent = d.z.pickup.drinks_waiting + " drinks waiting · " + d.standing + " standing with no seat";
      setPill(cards.pickup, statusOf("pickup", d));

      SEAT_ZONES.forEach(function (id) {
        var zone = d.z[id];
        cards[id].people.textContent = zone.people;
        cards[id].key.textContent = zone.open === false
          ? "closed to new customers to save energy · " + zone.dirty_tables + " dirty"
          : zone.tables_free + " clean tables free · " + zone.dirty_tables + " dirty · " + zone.seats + " seats";
        setPill(cards[id], statusOf(id, d));
      });

      cards.seating.free.textContent = d.freeTotal;
      cards.seating.key.textContent = d.standing + " standing with no seat · " + (d.z.seat_a.dirty_tables + d.z.seat_b.dirty_tables) + " dirty tables";
      cards.seating.tts.textContent = tts.seating;
      setPill(cards.seating, statusOf("seating", d));
    }

    // ---------- alerts ----------

    function waitingRecords() { return records.filter(function (r) { return r.status === "waiting"; }); }

    function renderLog() {
      refs.logEmpty.hidden = records.length > 0;
      refs.logBody.innerHTML = "";
      for (var i = records.length - 1; i >= 0; i--) {
        var r = records[i], a = r.alert, tr = el("tr", r.status === "waiting" ? "" : "done");
        var answer = STATUS_TEXT[r.status];
        if (r.status === "on_it") {
          answer = "on it in " + secs(r.response_s) + (r.via === "phone" ? " · real phone" : r.via === "auto" ? " · answered automatically, nobody tapped" : " · on screen") + (r.late ? " · late" : "");
        }
        [clock(a.t), LancarRules.zoneName(a.zone), a.to, a.why, r.seen_s == null ? "—" : secs(r.seen_s), answer].forEach(function (v) {
          tr.appendChild(el("td", null, v));
        });
        refs.logBody.appendChild(tr);
      }
    }

    function renderPhone() {
      var waiting = waitingRecords();
      refs.phone.innerHTML = "";
      if (!waiting.length) {
        var last = records[records.length - 1];
        if (last && last.status === "on_it") {
          var done = el("div", "notif notif-done");
          done.appendChild(el("div", "notif-head", "Lancar · " + clock(last.alert.t)));
          done.appendChild(el("div", "notif-title", "Clear tables · " + LancarRules.zoneName(last.alert.zone)));
          done.appendChild(el("div", "notif-body", (last.dispatched_to ? last.dispatched_to + " is on the way" : "Nobody was free to go") + " · answered in " + secs(last.response_s)));
          refs.phone.appendChild(done);
        } else {
          refs.phone.appendChild(el("div", "notif notif-idle", "No alert right now. Press Sudden rush, then Tables dirty."));
        }
        return;
      }
      waiting.forEach(function (r) {
        var a = r.alert, card = el("div", "notif");
        card.appendChild(el("div", "notif-head", "Lancar · " + clock(a.t) + " · for " + a.to));
        card.appendChild(el("div", "notif-title", "Clear tables · " + LancarRules.zoneName(a.zone)));
        card.appendChild(el("div", "notif-body", a.why));
        var b = el("button", "btn btn-onit", "On it");
        b.type = "button";
        b.addEventListener("click", function () { humanTapped = true; answer({ id: a.id, by: a.to, status: "on_it", t: sim.state().t }, "screen"); });
        card.appendChild(b);
        var wait = el("div", "notif-wait", "");
        wait.setAttribute("data-wait", a.id);
        card.appendChild(wait);
        refs.phone.appendChild(card);
      });
    }

    function openCountChanged() {
      bus.publish("alerts-open", waitingRecords().length);
      renderLog();
      renderPhone();
    }

    function onZoneState(msg) {
      latest = msg;
      var d = derive(msg), now = LancarRules.seconds(msg.t);
      if (firstS === null) firstS = now;
      samples.push({ s: now, q: d.z.queue.people, f: d.freeTotal });
      if (samples.length > TREND_STEPS) samples.shift();

      var events = rules.onZoneState(msg), changed = false;
      for (var i = 0; i < events.length; i++) {
        var e = events[i];
        if (e.kind === "alert") {
          var rec = { alert: e.alert, sent_ms: Date.now(), status: "waiting", seen_s: null, response_s: null, via: null, dispatched_to: null };
          records.push(rec);
          byAlertId[e.alert.id] = rec;
          bus.publish("alert", e.alert);
          if (push) push.sendAlert(e.alert);
        } else if (byAlertId[e.id] && byAlertId[e.id].status === "waiting") {
          byAlertId[e.id].status = e.kind; // "missed" or "resolved"
        }
        changed = true;
      }
      if (changed) openCountChanged();
      scheduleRender();
    }

    // An acknowledgement, from the on-screen phone or from a real one.
    function answer(ack, via) {
      var rec = byAlertId[ack.id];
      if (!rec) return;
      var elapsed = (Date.now() - rec.sent_ms) / 1000;
      if (via === "phone") phoneHeard = true;
      if (ack.status === "seen") {
        if (rec.seen_s == null) { rec.seen_s = elapsed; renderLog(); }
        return;
      }
      // A tap that comes after the 30 s hand-over still counts, as long as the tables are still dirty.
      var late = rec.status === "missed";
      if (ack.status !== "on_it" || (rec.status !== "waiting" && !late)) return;
      var stillDirty = latest && byId(latest.zones)[rec.alert.zone].dirty_tables > 0;
      if (late && !stillDirty) return;
      rec.status = "on_it";
      rec.response_s = elapsed;
      rec.via = via;
      rec.late = late;
      var now = sim.state().now_s, who = rules.candidates(rec.alert, now);
      for (var c = 0; c < who.length && !rec.dispatched_to; c++) {
        if (sim.dispatch(who[c], rec.alert.type, rec.alert.zone)) rec.dispatched_to = who[c];
      }
      rules.ack(rec.alert.id, rec.dispatched_to || rec.alert.to, now, rec.alert.zone).forEach(function (id) {
        if (id !== rec.alert.id && byAlertId[id] && byAlertId[id].status === "waiting") byAlertId[id].status = "resolved";
      });
      bus.publish("ack", { id: rec.alert.id, by: ack.by || rec.alert.to, status: "on_it", t: sim.state().t });
      bus.publish("alert-timing", { id: rec.alert.id, seen_s: rec.seen_s, response_s: rec.response_s, via: via === "phone" ? "phone" : "screen" });
      openCountChanged();
    }

    // ---------- a real phone ----------

    function crewUrl(topic) {
      var u = new URL("crew.html", window.location.href);
      u.search = "?t=" + encodeURIComponent(topic);
      return u.toString();
    }

    function connectPhone(topic, isPrivate) {
      if (push || !window.LancarPush) return;
      topic = topic || LancarPush.randomTopic();
      if (!isPrivate) { try { window.sessionStorage.setItem("lancar-topic", topic); } catch (e) { /* private browsing */ } }
      teamPhone = !!isPrivate;
      push = LancarPush.create({ base: "https://ntfy.sh", topic: topic, crewUrl: crewUrl(topic) });
      push.onAck(function (ack) { answer(ack, "phone"); });
      var statusEl = el("span", "linkstate", "connecting");
      push.onStatus(function (s) { statusEl.textContent = s === "open" ? "listening for the phone" : s; statusEl.className = "linkstate linkstate-" + s; });
      refs.link.innerHTML = "";
      if (isPrivate) {
        refs.link.appendChild(el("p", "note", "Alerts also go to the team's own phone as a real push notification."));
      } else {
        var qr = el("div", "qr");
        qr.innerHTML = LancarQr.toSvg(crewUrl(topic), { scale: 3, margin: 3 });
        refs.link.appendChild(qr);
        refs.link.appendChild(el("p", "note", "Scan with a phone camera. That phone becomes the crew phone: the next alert arrives on it and On it comes back here. No app, no sign-in."));
        var open = el("a", "linkopen", "No phone to hand? Open the crew page in a new tab");
        open.href = crewUrl(topic); open.target = "_blank"; open.rel = "noopener";
        refs.link.appendChild(open);
      }
      refs.link.appendChild(statusEl);
      if (!isPrivate) {
        var stop = el("button", "btn linkstop", "Stop using a phone");
        stop.type = "button";
        stop.addEventListener("click", disconnectPhone);
        refs.link.appendChild(stop);
      }
    }

    // Back to the on-screen phone only.
    function disconnectPhone() {
      if (push) push.close();
      push = null; phoneHeard = false; teamPhone = false;
      try { window.sessionStorage.removeItem("lancar-topic"); } catch (e) { /* private browsing */ }
      refs.link.innerHTML = "";
      var b = el("button", "btn", "Use a real phone");
      b.type = "button";
      b.addEventListener("click", function () { connectPhone(null, false); });
      refs.link.appendChild(b);
      refs.link.appendChild(el("p", "note", "Sends the alert over the internet to a phone you scan in."));
    }

    q("#d-connect").addEventListener("click", function () { connectPhone(null, false); });
    if (opts.topic) connectPhone(opts.topic, true);
    else {
      // A phone scanned in earlier stays linked when the page reloads (for example at another time of day).
      var saved = null;
      try { saved = window.sessionStorage.getItem("lancar-topic"); } catch (e) { /* private browsing */ }
      if (saved) connectPhone(saved, false);
    }

    bus.subscribe("zone-state", onZoneState);
    renderLog();
    renderPhone();

    return {
      latest: function () { return latest; },
      records: function () { return records.slice(); },
      slot: function (name) { return q('[data-slot="' + name + '"]'); }
    };
  }

  function template() {
    return '' +
      '<div class="dash-head"><h2>Lancar dashboard</h2><span class="live" id="d-live">live</span></div>' +
      '<div class="tabs">' +
      '<button type="button" class="tab active" data-tab="live">Live</button>' +
      '<button type="button" class="tab" data-tab="space">Flow and space</button>' +
      '<button type="button" class="tab" data-tab="energy">Energy</button>' +
      '<button type="button" class="tab" data-tab="plan">Plan ahead</button>' +
      '<button type="button" class="tab" data-tab="door">Door screen</button>' +
      '<button type="button" class="tab" data-tab="net">Network</button></div>' +
      '<div data-pane="live">' +
      '<div class="cards" id="d-cards"></div>' +
      '<div class="row">' +
      '<section class="panel"><h3>Alerts sent to crew</h3>' +
      '<table class="log"><thead><tr><th>Sent</th><th>Zone</th><th>To</th><th>Why</th><th>Reached phone</th><th>Answer</th></tr></thead>' +
      '<tbody id="d-log-body"></tbody></table>' +
      '<p class="empty" id="d-log-empty">Nothing sent yet.</p>' +
      '<p class="note">Times are real seconds. While an alert is waiting, the simulated clock runs at real speed.</p></section>' +
      '<aside class="phone-wrap"><h3>Crew phone <span class="tag">on screen</span></h3>' +
      '<div class="phone" id="d-phone" aria-live="polite"></div>' +
      '<div class="link" id="d-link"><button type="button" class="btn" id="d-connect">Use a real phone</button>' +
      '<p class="note">Sends the alert over the internet to a phone you scan in.</p></div></aside>' +
      '</div>' +
      '</div>' +
      '<div data-pane="space" hidden><div data-slot="journey"></div><div data-slot="heat"></div></div>' +
      '<div data-pane="energy" hidden><div data-slot="energy"></div></div>' +
      '<div data-pane="plan" hidden><div data-slot="plan"></div></div>' +
      '<div data-pane="net" hidden><div data-slot="net"></div></div>' +
      '<div data-pane="door" hidden><div data-slot="door"></div>' +
      '<p class="note"><a href="door.html" target="_blank" rel="noopener">Open the door screen in its own window</a> for a second display. Keep this page open in the same browser.</p></div>';
  }

  return { create: create };
})();
