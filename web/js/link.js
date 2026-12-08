/* LancarLink: the link between the shop's gateway and Lancar. It stands in for the 5G leg of the
   demo, which is simulated: every zone-state message goes through it and may be delayed or dropped.
   The numbers it uses are assumptions a person can change, never measurements.
   No DOM, so the same code runs in the browser and in node. Deterministic for a given seed. */
(function (root) {
  "use strict";

  var KEYS = ["delay_s", "jitter_s", "loss", "outage_every_s", "outage_len_s"];

  // Assumptions for the what-if, labelled as such in the UI.
  var PRESETS = {
    lane: { delay_s: 0.05, jitter_s: 0.05, loss: 0, outage_every_s: 0, outage_len_s: 0 },
    shared: { delay_s: 4, jitter_s: 12, loss: 0.15, outage_every_s: 600, outage_len_s: 90 }
  };

  // mulberry32: a small seeded generator. Same seed, same sequence.
  function mulberry32(seed) {
    var a = (seed >>> 0) || 1;
    return function () {
      a |= 0;
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function num(v, fallback) { return typeof v === "number" && isFinite(v) ? v : fallback; }
  function copy(o) { var out = {}, k; for (k in o) if (Object.prototype.hasOwnProperty.call(o, k)) out[k] = o[k]; return out; }

  // Every setting is a non-negative number; loss is also capped at 1.
  function normalise(p) {
    var out = {}, i;
    for (i = 0; i < KEYS.length; i++) out[KEYS[i]] = Math.max(0, num(p[KEYS[i]], 0));
    out.loss = Math.min(1, out.loss);
    return out;
  }

  function same(a, b) {
    for (var i = 0; i < KEYS.length; i++) if (a[KEYS[i]] !== b[KEYS[i]]) return false;
    return true;
  }

  // create({ seed, deliver }) -> a link. deliver(msg) is called for each message that arrives, in order.
  function create(opts) {
    opts = opts || {};
    var deliver = typeof opts.deliver === "function" ? opts.deliver : function () {};
    var random = mulberry32(num(opts.seed, 1));
    var cfg = copy(PRESETS.lane);
    var queue = [];            // { msg, sent, at } waiting to be delivered, earliest first
    var lastNow = 0;           // the last nowS seen, for in_outage
    var cutUntil = 0;          // a one-off outage: the link is down until this simulated second

    var sent = 0, delivered = 0, dropped = 0;
    var win = { sum: 0, count: 0, max: 0, sent: 0, dropped: 0 }; // since the last set()
    var lastDelay = 0;

    // The link is down for outage_len_s every outage_every_s (counted from simulated second 0).
    function inOutage(nowS) {
      if (nowS < cutUntil) return true;
      if (cfg.outage_every_s <= 0 || cfg.outage_len_s <= 0) return false;
      return (nowS % cfg.outage_every_s) < cfg.outage_len_s;
    }

    function drain(nowS) {
      while (queue.length && queue[0].at <= nowS) {
        var item = queue.shift();
        var d = item.at - item.sent;
        delivered++;
        win.count++;
        win.sum += d;
        if (d > win.max) win.max = d;
        lastDelay = d;
        deliver(item.msg);
      }
    }

    var link = {
      // set(settings) changes any of the five settings and starts the averages again.
      set: function (settings) {
        var next = copy(cfg), k;
        if (settings) for (k in settings) if (Object.prototype.hasOwnProperty.call(settings, k)) next[k] = settings[k];
        cfg = normalise(next);
        win = { sum: 0, count: 0, max: 0, sent: 0, dropped: 0 };
        return link.config();
      },

      // send(msg, nowS): one message enters the link at simulated time nowS. Call tick after it.
      send: function (msg, nowS) {
        nowS = num(nowS, lastNow);
        lastNow = nowS;
        sent++;
        win.sent++;
        if (inOutage(nowS) || (cfg.loss > 0 && random() < cfg.loss)) {
          dropped++;
          win.dropped++;
          return;
        }
        var delay = cfg.delay_s + (cfg.jitter_s > 0 ? random() * cfg.jitter_s : 0);
        var at = nowS + delay;
        // Never overtake: a later message waits for the one before it.
        var prev = queue.length ? queue[queue.length - 1].at : null;
        if (prev !== null && at < prev) at = prev;
        queue.push({ msg: msg, sent: nowS, at: at });
      },

      // tick(nowS): delivers every queued message that is due by simulated time nowS.
      tick: function (nowS) {
        nowS = num(nowS, lastNow);
        lastNow = nowS;
        drain(nowS);
      },

      // cut(untilS): takes the link down until simulated time untilS, whatever the settings say.
      cut: function (untilS) { cutUntil = num(untilS, 0); },

      config: function () { return copy(cfg); },

      stats: function () {
        return {
          sent: sent,
          delivered: delivered,
          dropped: dropped,
          queued: queue.length,
          avg_delay_s: win.count ? win.sum / win.count : 0,
          max_delay_s: win.max,
          last_delay_s: lastDelay,
          in_outage: inOutage(lastNow),
          sent_since_set: win.sent,
          dropped_since_set: win.dropped
        };
      },

      matches: function (preset) { return same(cfg, normalise(preset || {})); }
    };
    return link;
  }

  root.LancarLink = { create: create, PRESETS: PRESETS, mulberry32: mulberry32, KEYS: KEYS };
})(typeof window !== "undefined" ? window : globalThis);
