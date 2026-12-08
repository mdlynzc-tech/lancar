/* Node checks for web/js/link.js and web/js/net.js. Run: node web/tests/check-net.js
   Pure functions only: no window, no document, no browser, no network. */
"use strict";
var fs = require("fs");
var path = require("path");
require("../js/link.js");
require("../js/net.js");
var Link = globalThis.LancarLink;
var Net = globalThis.LancarNet;
var contract = require(path.join(__dirname, "..", "..", "contract", "zone-state.json"));

var failures = 0, checks = 0;
function check(name, ok, detail) {
  checks++;
  if (!ok) failures++;
  console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === undefined ? "" : "  -> " + JSON.stringify(detail)));
}

// Push `n` numbered messages through a link, one every 2 simulated seconds.
function run(settings, n, seed) {
  var got = [];
  var link = Link.create({ seed: seed, deliver: function (m) { got.push(m); } });
  link.set(settings);
  for (var i = 0; i < n; i++) {
    link.send(i, i * 2);
    link.tick(i * 2 + 1); // a message is due a little after it was sent
  }
  return { got: got, stats: link.stats(), config: link.config() };
}
function inOrder(got) {
  for (var i = 1; i < got.length; i++) if (got[i] <= got[i - 1]) return false;
  return true;
}

var lane = Link.PRESETS.lane, shared = Link.PRESETS.shared;

// ---------- presets ----------
check("presets: lane and shared with the documented values",
  JSON.stringify(lane) === JSON.stringify({ delay_s: 0.05, jitter_s: 0.05, loss: 0, outage_every_s: 0, outage_len_s: 0 }) &&
  JSON.stringify(shared) === JSON.stringify({ delay_s: 4, jitter_s: 12, loss: 0.15, outage_every_s: 600, outage_len_s: 90 }), [lane, shared]);

// ---------- lane preset: 1,000 messages ----------
var a = run(lane, 1000, 7);
check("lane: 1,000 sent, 1,000 delivered, 0 dropped",
  a.stats.sent === 1000 && a.stats.delivered === 1000 && a.stats.dropped === 0 && a.got.length === 1000, a.stats);
check("lane: all arrive in order", inOrder(a.got));
check("lane: average delay under 0.2 s", a.stats.avg_delay_s > 0 && a.stats.avg_delay_s < 0.2, a.stats.avg_delay_s);
check("lane: delay stays inside delay_s + jitter_s", a.stats.max_delay_s <= 0.1 + 1e-9, a.stats.max_delay_s);
check("lane: nothing left queued, no outage", a.stats.queued === 0 && a.stats.in_outage === false);

// ---------- shared preset ----------
var b = run(shared, 1000, 7);
var share = b.stats.dropped / b.stats.sent;
check("shared: some are dropped, between 5 % and 40 %", share > 0.05 && share < 0.40, { dropped: b.stats.dropped, share: share });
check("shared: counts add up", b.stats.dropped + b.stats.delivered + b.stats.queued === 1000, b.stats);
check("shared: none arrive out of order", inOrder(b.got));
check("shared: average delay over 4 s", b.stats.avg_delay_s > 4, b.stats.avg_delay_s);

// ---------- outage ----------
(function () {
  var got = [];
  var link = Link.create({ seed: 3, deliver: function (m) { got.push(m); } });
  link.set({ delay_s: 0, jitter_s: 0, loss: 0, outage_every_s: 600, outage_len_s: 90 });
  var i, before = 0;
  for (i = 0; i < 90; i += 3) { link.send("in" + i, i); link.tick(i); }
  check("outage: everything sent inside the first outage is dropped", got.length === 0 && link.stats().dropped === 30 && link.stats().in_outage === true, link.stats());
  link.send("edge-first", 90); link.tick(90);
  check("outage: the link is back at 90 s", got.length === 1 && link.stats().in_outage === false, link.stats());
  for (i = 100; i < 600; i += 50) { link.send("ok" + i, i); link.tick(i); }
  before = got.length;
  for (i = 600; i < 690; i += 10) { link.send("in" + i, i); link.tick(i); }
  check("outage: the second outage (600 to 690 s) drops everything sent inside it", got.length === before && link.stats().in_outage === true, link.stats());
  link.send("edge-second", 690); link.tick(690);
  check("outage: back again at 690 s", got.length === before + 1 && got[got.length - 1] === "edge-second");
  check("outage: with no outage settings nothing is dropped for that reason", (function () {
    var c = run({ delay_s: 0, jitter_s: 0, loss: 0, outage_every_s: 0, outage_len_s: 90 }, 200, 3);
    return c.stats.dropped === 0 && c.stats.in_outage === false;
  })());
})();

// ---------- same seed, same result ----------
var c1 = run(shared, 500, 42), c2 = run(shared, 500, 42), c3 = run(shared, 500, 43);
check("same seed gives the same delivered sequence twice", JSON.stringify(c1.got) === JSON.stringify(c2.got));
check("same seed gives the same stats twice", JSON.stringify(c1.stats) === JSON.stringify(c2.stats), [c1.stats, c2.stats]);
check("another seed gives another sequence", JSON.stringify(c1.got) !== JSON.stringify(c3.got));

// ---------- set resets the averages ----------
(function () {
  var link = Link.create({ seed: 7, deliver: function () {} });
  link.set(shared);
  for (var i = 0; i < 200; i++) { link.send(i, i * 2); link.tick(i * 2); }
  var before = link.stats();
  link.tick(1e6); // let everything still queued arrive
  link.set(shared);
  var after = link.stats();
  check("set: the averages start again (avg 0, max 0)", before.avg_delay_s > 4 && after.avg_delay_s === 0 && after.max_delay_s === 0, { before: before, after: after });
  link.set(lane);
  link.send("one", 1000); link.tick(1001);
  var one = link.stats();
  check("set: the next delivered message is the only one in the new average", one.avg_delay_s === one.max_delay_s && one.avg_delay_s === one.last_delay_s && one.sent_since_set === 1, one);
  check("set: the counts sent, delivered and dropped keep running", one.sent === 201 && one.delivered + one.dropped === 201, one);
  check("set: a partial set keeps the other settings", (function () {
    link.set(shared);
    link.set({ loss: 0.5 });
    var cfg = link.config();
    return cfg.loss === 0.5 && cfg.delay_s === 4 && cfg.jitter_s === 12 && cfg.outage_every_s === 600 && cfg.outage_len_s === 90;
  })(), link.config());
  check("set: bad values are made safe (negative to 0, loss above 1 to 1)", (function () {
    link.set({ delay_s: -5, jitter_s: NaN, loss: 2, outage_every_s: -1, outage_len_s: Infinity });
    var cfg = link.config();
    return cfg.delay_s === 0 && cfg.jitter_s === 0 && cfg.loss === 1 && cfg.outage_every_s === 0 && cfg.outage_len_s === 0;
  })(), link.config());
})();

// ---------- queueing and order ----------
(function () {
  var got = [];
  var link = Link.create({ seed: 1, deliver: function (m) { got.push(m); } });
  link.set({ delay_s: 0, jitter_s: 0, loss: 0, outage_every_s: 0, outage_len_s: 0 });
  link.send("a", 10);
  check("send without tick leaves the message queued", got.length === 0 && link.stats().queued === 1, link.stats());
  link.tick(10);
  check("tick delivers a message that is due", got.length === 1 && got[0] === "a" && link.stats().queued === 0);
  check("stats() has the nine documented fields",
    ["sent", "delivered", "dropped", "queued", "avg_delay_s", "max_delay_s", "last_delay_s", "in_outage"].every(function (k) { return k in link.stats(); }), Object.keys(link.stats()).sort());
  check("config() returns a copy", (function () { var cfg = link.config(); cfg.delay_s = 99; return link.config().delay_s === 0; })());
})();

// ---------- LancarNet.rate ----------
var sample = JSON.parse(JSON.stringify(contract));
var r = Net.rate(sample);
check("rate: bytes is the length of the message's JSON", r.bytes === JSON.stringify(sample).length && r.bytes > 100, r);
check("rate: kbps is bytes * 4 / 1000 (bytes * 8 / 2 bits per second)", Math.abs(r.kbps - r.bytes * 4 / 1000) < 1e-9 && Math.abs(r.kbps - r.bytes * 8 / 2 / 1000) < 1e-9, r.kbps);
check("rate: counts a multi-byte character as more than one byte", Net.rate({ name: "\u00e9\u4e2d" }).bytes === JSON.stringify({ name: "\u00e9\u4e2d" }).length + 3, Net.rate({ name: "\u00e9\u4e2d" }));

// ---------- pure text helpers ----------
check("alertLine: nothing before the first alert", Net.alertLine(null) === "No alert yet" && Net.alertLine(undefined) === "No alert yet");
check("alertLine: phone", Net.alertLine({ id: "a1", seen_s: 0.5, response_s: 6.2, via: "phone" }) === "reached the phone in 0.5 s \u00b7 answered in 6.2 s \u00b7 over a real phone", Net.alertLine({ seen_s: 0.5, response_s: 6.2, via: "phone" }));
check("alertLine: screen", Net.alertLine({ id: "a2", seen_s: null, response_s: 3.1, via: "screen" }) === "answered on screen in 3.1 s", Net.alertLine({ seen_s: null, response_s: 3.1, via: "screen" }));
check("alertLine: phone with no reach time leaves it out", Net.alertLine({ id: "a3", seen_s: null, response_s: 6.2, via: "phone" }) === "answered in 6.2 s \u00b7 over a real phone", Net.alertLine({ seen_s: null, response_s: 6.2, via: "phone" }));
check("readoutLines: uses last_delay_s for how old the shop picture is", /was 14 s ago/.test(Net.readoutLines({ sent: 100, delivered: 90, dropped: 10, queued: 0, avg_delay_s: 10.5, max_delay_s: 20, last_delay_s: 14, in_outage: false, sent_since_set: 100, dropped_since_set: 10 }).ago), Net.readoutLines({ sent: 100, delivered: 90, dropped: 10, avg_delay_s: 10.5, last_delay_s: 14, in_outage: false, sent_since_set: 100, dropped_since_set: 10 }));

// ---------- the path drawing ----------
var flat = Net.pathSVG(false), stacked = Net.pathSVG(true);
check("path: the word simulated appears in the drawing", /simulated/.test(flat) && /simulated/.test(stacked));
check("path: the word real appears in the drawing", />real</.test(flat) && />real</.test(stacked));
check("path: simulated labels carry tag tag-sim", (flat.match(/class="tag tag-sim nt-tagtext"/g) || []).length === 3, flat.match(/tag tag-sim/g));
check("path: six boxes, five arrows and one On it arrow back", (flat.match(/class="nt-box"/g) || []).length === 6 && (flat.match(/class="nt-arrow" x1/g) || []).length === 5 && /On it</.test(flat) && (flat.match(/class="nt-back" x1/g) || []).length === 1);
check("path: valid SVG markup in both layouts", (function () {
  function balanced(s) {
    var open = (s.match(/<(rect|text|line|polygon|polyline|svg)\b/g) || []).length;
    var selfClosed = (s.match(/\/>/g) || []).length;
    var closed = (s.match(/<\/(text|svg)>/g) || []).length;
    return open === selfClosed + closed;
  }
  return balanced(flat) && balanced(stacked) && /^<svg viewBox="0 0 \d+ \d+"/.test(flat) && /^<svg viewBox="0 0 \d+ \d+"/.test(stacked);
})());

// ---------- loads in node with no window and no document ----------
check("no window and no document in this run", typeof window === "undefined" && typeof document === "undefined");
check("link.js and net.js attach one global each", typeof Link.create === "function" && typeof Net.mount === "function" && typeof Net.rate === "function");
check("link.js never calls Math.random", !/Math\.random/.test(fs.readFileSync(path.join(__dirname, "..", "js", "link.js"), "utf8")));
check("net.js names no CDN, framework or chart library", !/(https?:\/\/|cdn|require\(|import )/.test(fs.readFileSync(path.join(__dirname, "..", "js", "net.js"), "utf8").replace(/ntfy\.sh, over the internet/g, "")));

console.log(failures ? failures + " of " + checks + " checks FAILED" : "ALL CHECKS PASSED");
process.exit(failures ? 1 : 0);
