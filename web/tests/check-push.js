/* Node checks for web/js/push.js. Run: node web/tests/check-push.js
   Uses a fake fetch and a fake EventSource; nothing touches the network. */
"use strict";
require("../js/push.js");
var Push = globalThis.LancarPush;

var failures = 0, checks = 0;
function check(name, ok, detail) {
  checks++;
  if (!ok) failures++;
  console.log((ok ? "ok   " : "FAIL ") + name + (ok || detail === undefined ? "" : "  -> " + JSON.stringify(detail)));
}
function json(s) { return JSON.parse(s); }
function waitFor(fn) {
  return new Promise(function (resolve, reject) {
    var tries = 0;
    (function tick() {
      try { var v = fn(); if (v) return resolve(v); } catch (e) { return reject(e); }
      if (++tries > 200) return reject(new Error("timed out waiting"));
      setTimeout(tick, 5);
    })();
  });
}

// ---------- fakes ----------
var fetchCalls = [];
var fetchMode = { ok: true, status: 200 };
globalThis.fetch = function (url, init) {
  fetchCalls.push({ url: url, init: init });
  if (fetchMode.reject) return Promise.reject(new Error("network down"));
  return Promise.resolve({ ok: fetchMode.ok, status: fetchMode.status });
};

var sources = [];
function FakeEventSource(url) {
  this.url = url;
  this.listeners = {};
  this.closed = false;
  sources.push(this);
}
FakeEventSource.prototype.addEventListener = function (type, fn) { (this.listeners[type] = this.listeners[type] || []).push(fn); };
FakeEventSource.prototype.emit = function (data, type) {
  (this.listeners[type || "message"] || []).forEach(function (fn) { fn({ type: type || "message", data: JSON.stringify(data) }); });
};
FakeEventSource.prototype.close = function () { this.closed = true; };
globalThis.EventSource = FakeEventSource;

// The topic below is made up for this test file only and is never used on the network.
var topic = "lancar-" + "t".repeat(20);
var crewUrl = "https://example.invalid/lancar/web/crew.html";
var alert = { id: "a-0007", type: "clear_tables", zone: "seat_a", to: "Dina", why: "4 dirty tables, 2 groups waiting", t: "2026-12-09T12:31:07+08:00" };

async function main() {
  var push = Push.create({ base: "https://ntfy.sh/", topic: topic, crewUrl: crewUrl });
  check("topic and ackTopic", push.topic === topic && push.ackTopic === topic + "-ack", [push.topic, push.ackTopic]);
  check("status starts idle", push.status() === "idle");

  // ---- publish an alert ----
  var r = await push.sendAlert(alert);
  check("sendAlert resolves { ok, sent_ms }", r.ok === true && typeof r.sent_ms === "number", r);
  var call = fetchCalls[0];
  check("publish goes to base with POST and a JSON body", call.url === "https://ntfy.sh" && call.init.method === "POST", [call.url, call.init.method]);
  var body = json(call.init.body);
  check("published topic, priority and tags", body.topic === topic && body.priority === 4 && body.tags.length === 1 && body.tags[0] === "bell", [body.topic, body.priority, body.tags]);
  check("published title", body.title === "Clear tables \u00b7 Seating A", body.title);
  check("published message is plain text a person can read", body.message === alert.why + ". For Dina. Simulated demo.", body.message);
  var embedded = LancarPush.alertFromLink(body.click);
  check("the full alert travels in the click link", JSON.stringify(embedded) === JSON.stringify(alert), embedded);
  check("click URL opens the crew page with topic and alert id", body.click.indexOf(crewUrl + "?t=" + topic + "&a=a-0007&") === 0, body.click);
  var action = body.actions[0];
  check("one On it action that POSTs the acknowledgement", body.actions.length === 1 && action.action === "http" && action.label === "On it" && action.method === "POST" &&
    action.url === "https://ntfy.sh/" + topic + "-ack" && action.clear === true && json(action.body).id === "a-0007" && json(action.body).by === "Dina" && json(action.body).status === "on_it", action);

  // ---- publish acknowledgements ----
  var r2 = await push.sendAck({ id: "a-0007", by: "Dina", status: "seen", t: "2026-12-09T12:31:09+08:00" });
  var ackBody = json(fetchCalls[1].init.body);
  check("sendAck posts to the ack topic with the ack as JSON in message", r2.ok && ackBody.topic === topic + "-ack" && json(ackBody.message).status === "seen" && json(ackBody.message).t === "2026-12-09T12:31:09+08:00", ackBody);
  await push.sendAck({ id: "a-0007", by: "Dina", status: "on_it" });
  var ackBody2 = json(json(fetchCalls[2].init.body).message);
  check("sendAck fills a missing t as ISO with +08:00", /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00/.test(ackBody2.t) && ackBody2.status === "on_it", ackBody2);

  // ---- failed network ----
  fetchMode.reject = true;
  var r3 = await push.sendAlert(alert);
  check("a failed fetch resolves { ok: false, error } and does not throw", r3.ok === false && r3.error === "network down", r3);
  fetchMode.reject = false; fetchMode.ok = false; fetchMode.status = 500;
  var r4 = await push.sendAlert(alert);
  check("an HTTP error resolves { ok: false }", r4.ok === false && r4.error === "HTTP 500", r4);
  fetchMode.ok = true; fetchMode.status = 200;

  // ---- subscriptions ----
  var statuses = [];
  push.onStatus(function (s) { statuses.push(s); });
  var gotAlerts = [], gotAcks = [];
  push.onAlert(function (a, meta) { gotAlerts.push({ a: a, meta: meta }); });
  push.onAck(function (a, meta) { gotAcks.push({ a: a, meta: meta }); });
  check("status is connecting after subscribing", push.status() === "connecting", push.status());
  check("two streams: alert topic and ack topic", sources.length === 2 && sources[0].url === "https://ntfy.sh/" + topic + "/sse" && sources[1].url === "https://ntfy.sh/" + topic + "-ack/sse", sources.map(function (s) { return s.url; }));

  sources[0].onopen();
  check("status is open after the stream opens", push.status() === "open" && statuses.join(",") === "connecting,open", statuses);
  sources[1].onerror();
  check("status is error after a stream error (EventSource keeps retrying)", push.status() === "error", push.status());

  var before = Date.now();
  sources[0].emit({ id: "n1", time: 1765255867, message: alert.why + ". For Dina. Simulated demo.", click: body.click });
  check("an incoming alert is parsed from the click link", gotAlerts.length === 1 && gotAlerts[0].a.id === "a-0007" && gotAlerts[0].a.to === "Dina" && gotAlerts[0].a.t === alert.t, gotAlerts[0]);
  check("alert meta carries received_ms, ntfy_time_s and id", gotAlerts[0].meta.ntfy_time_s === 1765255867 && gotAlerts[0].meta.id === "a-0007" && gotAlerts[0].meta.received_ms >= before && gotAlerts[0].meta.received_ms <= Date.now(), gotAlerts[0].meta);

  var noT = { id: "a-0008", type: "clear_tables", zone: "seat_b", to: "Ben", why: "3 dirty tables" };
  sources[0].emit({ id: "n2", time: 1765255867, message: "3 dirty tables. For Ben. Simulated demo.", click: crewUrl + "?t=" + topic + "&a=" + noT.id + "&ty=clear_tables&z=seat_b&to=Ben&w=3%20dirty%20tables" });
  check("a missing alert t is filled from time as ISO with +08:00", gotAlerts.length === 2 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/.test(gotAlerts[1].a.t) && Date.parse(gotAlerts[1].a.t) === 1765255867 * 1000, gotAlerts[1].a.t);

  var n = gotAlerts.length;
  sources[0].emit({ id: "n3", time: 1, message: "no marker here" });
  sources[0].emit({ id: "n4", time: 1, message: "text", click: "https://example.org/crew.html?t=x&a=%E0%A4%A" });
  sources[0].emit({ id: "n5", time: 1, message: "text", click: "https://example.org/crew.html?t=x&ty=clear_tables" });
  sources[0].emit({ id: "n6", time: 1 });
  check("bad alert messages are ignored", gotAlerts.length === n, gotAlerts.length - n);

  sources[0].emit({ id: "n7", time: 1, message: "x" }, "keepalive");
  check("non-message events are ignored", gotAlerts.length === n);

  sources[1].emit({ id: "n8", time: 1765255872, message: JSON.stringify({ id: "a-0007", by: "Dina", status: "on_it" }) });
  check("an acknowledgement is parsed and its t filled", gotAcks.length === 1 && gotAcks[0].a.id === "a-0007" && gotAcks[0].a.status === "on_it" && Date.parse(gotAcks[0].a.t) === 1765255872 * 1000 && /\+08:00$/.test(gotAcks[0].a.t) && gotAcks[0].meta.id === "a-0007" && gotAcks[0].meta.ntfy_time_s === 1765255872, gotAcks[0]);
  sources[1].emit({ id: "n9", time: 1, message: JSON.stringify({ id: "a-0008", by: "Ben", status: "seen", t: "2026-12-09T12:40:00+08:00" }) });
  check("a given ack t is kept", gotAcks.length === 2 && gotAcks[1].a.t === "2026-12-09T12:40:00+08:00", gotAcks[1].a);
  sources[1].emit({ id: "n10", time: 1, message: "not json" });
  sources[1].emit({ id: "n11", time: 1, message: JSON.stringify({ by: "Ben", status: "seen" }) });
  sources[1].emit({ id: "n12", time: 1, message: JSON.stringify({ id: "", status: "seen" }) });
  check("acknowledgements without an id or not JSON are ignored", gotAcks.length === 2, gotAcks.length);

  var raw = 0;
  push.onAck(function () { raw++; });
  var listener = sources[1].listeners.message[sources[1].listeners.message.length - 1];
  listener({ type: "message", data: "{bad json" });
  listener({ type: "message", data: "null" });
  listener({ type: "message", data: JSON.stringify({ time: 5 }) });
  check("raw events that are not JSON objects are ignored", raw === 0, raw);

  // ---- close and random topics ----
  push.close();
  check("close() closes both streams and reports idle", sources.every(function (s) { return s.closed; }) && push.status() === "idle", push.status());

  var t1 = Push.randomTopic(), t2 = Push.randomTopic();
  check("randomTopic is lancar- plus 20 characters [a-z0-9]", /^lancar-[a-z0-9]{20}$/.test(t1) && /^lancar-[a-z0-9]{20}$/.test(t2), [t1.length]);
  check("two random topics differ", t1 !== t2);

  var auto = Push.create({ crewUrl: crewUrl });
  check("create() makes its own topic when none is given", /^lancar-[a-z0-9]{20}$/.test(auto.topic) && auto.ackTopic === auto.topic + "-ack");

  var clicks = Push.create({ base: "https://ntfy.sh", topic: topic, crewUrl: "https://example.invalid/crew.html?x=1" });
  await clicks.sendAlert({ id: "a 1/2" });
  check("click URL joins an existing query string and encodes the id", json(fetchCalls[fetchCalls.length - 1].init.body).click === "https://example.invalid/crew.html?x=1&t=" + topic + "&a=a%201%2F2");

  console.log(failures ? failures + " of " + checks + " checks FAILED" : "ALL CHECKS PASSED (" + checks + " checks)");
  process.exit(failures ? 1 : 0);
}

main().catch(function (e) { console.log("FAIL  unexpected error: " + (e && e.stack || e)); process.exit(1); });
