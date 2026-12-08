/* LancarPush: publish and subscribe over the public ntfy.sh service.
   One alert topic and one acknowledgement topic per visitor; topics are made at run time
   and never written into any file. Loads in the browser (window) and in node (globalThis). */
(function (root) {
  "use strict";

  var ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
  var ZONE_NAMES = { queue: "Queue", pickup: "Pickup", seat_a: "Seating A", seat_b: "Seating B" };
  var TYPE_NAMES = { clear_tables: "Clear tables", take_orders: "Take orders along the queue" };

  function randomTopic() {
    var cryptoObj = root.crypto || (typeof globalThis !== "undefined" && globalThis.crypto);
    var out = "lancar-", buf = new Uint8Array(20);
    while (out.length < 7 + 20) {
      cryptoObj.getRandomValues(buf);
      for (var i = 0; i < buf.length && out.length < 27; i++) {
        var b = buf[i];
        if (b < 180) out += ALPHABET[b % 36]; // reject 180..255 so every character is equally likely
      }
    }
    return out;
  }

  // Seconds since 1970 -> ISO string with a +08:00 offset (the demo runs on Malaysian time).
  function isoFromSeconds(sec) {
    if (typeof sec !== "number" || !isFinite(sec)) return null;
    var d = new Date(Math.round(sec * 1000) + 8 * 3600 * 1000);
    function p(n) { return (n < 10 ? "0" : "") + n; }
    return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) +
      "T" + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + "+08:00";
  }

  function isoNow() { return isoFromSeconds(Date.now() / 1000); }

  function parseMessage(data) {
    try {
      var obj = typeof data === "string" ? JSON.parse(data) : data;
      return obj && typeof obj === "object" ? obj : null;
    } catch (e) { return null; }
  }

  // The alert's fields travel in the notification's click link (the crew page URL), so the text a
  // person reads on a lock screen stays clean: ?t=<topic>&a=<id>&ty=<type>&z=<zone>&to=<name>&w=<why>&ww=<why this person>.
  function alertFromLink(link) {
    if (typeof link !== "string") return null;
    var at = link.indexOf("?");
    if (at < 0) return null;
    var out = {}, parts = link.slice(at + 1).split("#")[0].split("&");
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf("=");
      if (eq < 0) continue;
      try { out[parts[i].slice(0, eq)] = decodeURIComponent(parts[i].slice(eq + 1).replace(/\+/g, " ")); } catch (e) { return null; }
    }
    if (!out.a) return null;
    var alert = { id: out.a };
    if (out.ty) alert.type = out.ty;
    if (out.z) alert.zone = out.z;
    if (out.to) alert.to = out.to;
    if (out.w) alert.why = out.w;
    if (out.ww) alert.who_why = out.ww;
    if (out.at) alert.t = out.at;
    return alert;
  }

  function parseAlert(obj) {
    var alert = alertFromLink(obj.click);
    if (!alert) return null;
    if (!alert.t) alert.t = isoFromSeconds(obj.time);
    return alert;
  }

  function parseAck(obj) {
    if (typeof obj.message !== "string") return null;
    var ack;
    try { ack = JSON.parse(obj.message); } catch (e) { return null; }
    if (!ack || typeof ack !== "object" || !ack.id) return null;
    if (!ack.t) ack.t = isoFromSeconds(obj.time);
    return ack;
  }

  function create(opts) {
    opts = opts || {};
    var base = (opts.base || "https://ntfy.sh").replace(/\/+$/, "");
    var topic = opts.topic || randomTopic();
    var ackTopic = topic + "-ack";
    var fetchFn = opts.fetch || root.fetch;
    var EventSourceCtor = opts.EventSource || root.EventSource;

    var streams = {};      // kind -> EventSource
    var handlers = { alert: [], ack: [] };
    var statusHandlers = [];
    var status = "idle";

    function setStatus(next) {
      if (next === status) return;
      status = next;
      for (var i = 0; i < statusHandlers.length; i++) statusHandlers[i](status);
    }

    // Never throw from a network failure.
    function post(payload) {
      var sent_ms = Date.now();
      if (typeof fetchFn !== "function") return Promise.resolve({ ok: false, error: "fetch is not available", sent_ms: sent_ms });
      return fetchFn(base, { method: "POST", body: JSON.stringify(payload) }).then(function (res) {
        if (!res || !res.ok) return { ok: false, error: "HTTP " + (res && res.status), sent_ms: sent_ms };
        return { ok: true, sent_ms: sent_ms };
      }).catch(function (err) {
        return { ok: false, error: (err && err.message) || String(err), sent_ms: sent_ms };
      });
    }

    function sendAlert(alert) {
      alert = alert || {};
      var crewUrl = opts.crewUrl || "";
      var click = crewUrl + (crewUrl.indexOf("?") >= 0 ? "&" : "?") + "t=" + encodeURIComponent(topic) + "&a=" + encodeURIComponent(alert.id || "");
      var extra = { ty: alert.type, z: alert.zone, to: alert.to, w: alert.why, ww: alert.who_why, at: alert.t };
      for (var k in extra) if (extra[k]) click += "&" + k + "=" + encodeURIComponent(extra[k]);
      var actionBody = JSON.stringify({ id: alert.id, by: alert.to, status: "on_it" });
      // The lock screen shows the reason and why this person, the same two lines as the page.
      var human = (alert.why || "") + ". " + (alert.who_why ? alert.who_why : "For " + (alert.to || "the crew") + ".") + " Simulated demo.";
      return post({
        topic: topic,
        title: (TYPE_NAMES[alert.type] || alert.type || "Task") + (alert.type === "take_orders" ? "" : " \u00b7 " + (ZONE_NAMES[alert.zone] || alert.zone || "")),
        message: human,
        priority: 4,
        tags: ["bell"],
        click: click,
        actions: [{ action: "http", label: "On it", method: "POST", url: base + "/" + ackTopic, body: actionBody, clear: true }]
      });
    }

    function sendAck(ack) {
      ack = ack || {};
      var out = { id: ack.id, by: ack.by, status: ack.status === "on_it" ? "on_it" : "seen", t: ack.t || isoNow() };
      return post({ topic: ackTopic, message: JSON.stringify(out) });
    }

    function connect(kind) {
      if (streams[kind] || typeof EventSourceCtor !== "function") return;
      var url = base + "/" + (kind === "alert" ? topic : ackTopic) + "/sse";
      var es = new EventSourceCtor(url);
      streams[kind] = es;
      setStatus("connecting");
      es.onopen = function () { setStatus("open"); };
      es.onerror = function () { setStatus("error"); }; // EventSource retries by itself
      es.addEventListener("message", function (ev) {
        if (!ev || ev.type !== "message") return;
        var obj = parseMessage(ev.data);
        if (!obj) return;
        var item = kind === "alert" ? parseAlert(obj) : parseAck(obj);
        if (!item) return;
        var meta = { received_ms: Date.now(), ntfy_time_s: obj.time, id: item.id };
        var list = handlers[kind];
        for (var i = 0; i < list.length; i++) {
          try { list[i](item, meta); } catch (e) { if (root.console && root.console.error) root.console.error(e); }
        }
      });
    }

    return {
      topic: topic,
      ackTopic: ackTopic,
      sendAlert: sendAlert,
      sendAck: sendAck,
      onAlert: function (fn) { handlers.alert.push(fn); connect("alert"); },
      onAck: function (fn) { handlers.ack.push(fn); connect("ack"); },
      status: function () { return status; },
      onStatus: function (fn) { statusHandlers.push(fn); },
      close: function () {
        Object.keys(streams).forEach(function (k) { streams[k].close(); delete streams[k]; });
        setStatus("idle");
      }
    };
  }

  root.LancarPush = { create: create, randomTopic: randomTopic, alertFromLink: alertFromLink };
})(typeof window !== "undefined" ? window : globalThis);
