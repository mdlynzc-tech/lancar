// Headless checks for web/js/rules.js. Run from the repo root: node web/tests/check-rules.js
// Feeds hand-made zone-state messages to the rules, so every number here is chosen, not simulated.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
const ctx = { console, Math, Date, JSON };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ["rng.js", "bus.js", "sim.js", "rules.js", "link.js", "runs.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, "web", "js", f), "utf8"), ctx, { filename: f });
}

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail !== undefined ? "  -> " + detail : ""));
  if (!ok) failed++;
}

const { LancarRules, LancarSim, LancarRuns } = ctx;
const DAY0_MS = Date.UTC(2026, 11, 8, 16, 0, 0);
function iso(sec) {
  const d = new Date(DAY0_MS + sec * 1000 + 8 * 3600 * 1000);
  const p = (n) => (n < 10 ? "0" : "") + n;
  return d.getUTCFullYear() + "-" + p(d.getUTCMonth() + 1) + "-" + p(d.getUTCDate()) + "T" + p(d.getUTCHours()) + ":" + p(d.getUTCMinutes()) + ":" + p(d.getUTCSeconds()) + "+08:00";
}
// A zone-state message in the frozen shape. o: { q, dw, standing, freeA, dirtyA, freeB, dirtyB }
function msg(sec, o) {
  return {
    t: iso(sec), outlet: "demo-1", source: "simulated",
    zones: [
      { id: "queue", people: o.q || 0, in_total: 0, dwell_s: 0 },
      { id: "pickup", people: 0, in_total: 0, drinks_waiting: o.dw || 0, waiting_seat: o.standing || 0 },
      { id: "seat_a", people: 0, in_total: 0, seats: 12, tables_free: o.freeA == null ? 6 : o.freeA, dirty_tables: o.dirtyA || 0, open: true },
      { id: "seat_b", people: 0, in_total: 0, seats: 10, tables_free: o.freeB == null ? 5 : o.freeB, dirty_tables: o.dirtyB || 0, open: true }
    ],
    sensors: []
  };
}
const T0 = 9 * 3600;                 // 09:00, everyone on shift
const crew = LancarSim.defaultCrew(); // Ben the floater starts at 08:20
// Feeds the same reading every 2 s from `from` to `to` (seconds), returns every event.
function feed(rules, from, to, o, callOpts) {
  const out = [];
  for (let s = from; s <= to; s += 2) rules.onZoneState(msg(s, typeof o === "function" ? o(s) : o), callOpts).forEach((e) => out.push(Object.assign({ at: s }, e)));
  return out;
}
const kinds = (ev) => ev.map((e) => e.kind + (e.alert ? ":" + e.alert.type : "") + (e.notice ? ":" + e.notice.type : "")).join(",");
const BASE_KEYS = ["id", "type", "zone", "to", "why", "t"];
const OPTIONAL = ["who_why", "basis", "in_min"];

check("QUEUE_ROOM is exported", LancarRules.QUEUE_ROOM === 8, LancarRules.QUEUE_ROOM);

// ---------- the queue alert ----------
let r = LancarRules.create({ crew });
let ev = feed(r, T0, T0 + 28, { q: 12, dw: 2 });
check("no queue alert before the condition has held 30 s", ev.length === 0, kinds(ev));
ev = feed(r, T0 + 30, T0 + 30, { q: 12, dw: 2 });
const qa = ev[0] && ev[0].alert;
check("queue past the door with bar slack raises take_orders", ev.length === 1 && qa.type === "take_orders" && qa.zone === "queue", kinds(ev));
check("the alert goes to the floater", qa && qa.to === "Ben", qa && qa.to);
check("the queue why is plain", qa && qa.why === "Queue is 12, 4 past the door. The bar has 2 drinks waiting and can take more orders", qa && qa.why);
check("who_why from the roster", qa && qa.who_why === "Ben is the floater, so Chong and Dina stay on the bar.", qa && qa.who_why);
check("basis is threshold, no in_min", qa && qa.basis === "threshold" && !("in_min" in qa));
check("alert keeps {id, type, zone, to, why, t} and only the optional extras",
  qa && BASE_KEYS.every((k) => k in qa) && Object.keys(qa).every((k) => BASE_KEYS.indexOf(k) >= 0 || OPTIONAL.indexOf(k) >= 0), qa && Object.keys(qa).join(","));
ev = feed(r, T0 + 32, T0 + 40, { q: 12, dw: 2 });
check("one open alert per zone: no repeat while it waits", ev.length === 0, kinds(ev));
ev = feed(r, T0 + 42, T0 + 42, { q: 6, dw: 2 });
check("withdrawn once the queue is back to 6", ev.length === 1 && ev[0].kind === "resolved" && ev[0].id === qa.id, kinds(ev));

// The queue only ever gets the spare pair of hands: before the floater's shift, a notice instead.
r = LancarRules.create({ crew });
ev = feed(r, 8 * 3600, 8 * 3600 + 30, { q: 10, dw: 2 });
const n0 = ev[0] && ev[0].notice;
check("before 08:20 nobody is spare: a notice, not an alert", ev.length === 1 && ev[0].kind === "notice" && r.open().length === 0, kinds(ev));
check("the notice says nobody is spare", n0 && n0.why === "Queue is 10, 2 past the door. Nobody is spare to take orders along the queue.", n0 && n0.why);
check("its who_why names the shift", n0 && n0.who_why === "Nobody is spare until Ben starts at 08:20, and the baristas and the till stay where they are.", n0 && n0.who_why);
const tablesAlert = { id: "a-t", type: "clear_tables", zone: "seat_a", to: "Ben" };
check("the till person is never a candidate", r.candidates(tablesAlert, T0).indexOf("Aina") < 0 && r.candidates(qa, T0).indexOf("Aina") < 0, r.candidates(tablesAlert, T0).join(","));
check("the queue is offered to floaters only, never a barista", r.candidates(qa, T0).join(",") === "Ben", r.candidates(qa, T0).join(","));

// ---------- the bottleneck check ----------
r = LancarRules.create({ crew });
ev = feed(r, T0, T0 + 30, { q: 12, dw: 9 });
const n1 = ev[0] && ev[0].notice;
check("bar behind: a notice, not an alert", ev.length === 1 && ev[0].kind === "notice" && n1.type === "at_capacity" && n1.zone === "queue", kinds(ev));
check("the notice says what the number is, in one plain sentence", n1 && n1.why === "Queue is 12, 4 past the door. The bar has 9 drinks waiting, so taking orders along the queue would only move the crowd to pickup.", n1 && n1.why);
check("the notice has {id, type, zone, why, t, who_why}", n1 && ["id", "type", "zone", "why", "t", "who_why"].every((k) => k in n1) && Object.keys(n1).length === 6, n1 && Object.keys(n1).join(","));
check("nobody is alerted while the bar is behind", r.open().length === 0);
ev = feed(r, T0 + 32, T0 + 30 + 298, { q: 12, dw: 9 });
check("at most one notice every 5 minutes", ev.length === 0, kinds(ev));
ev = feed(r, T0 + 30 + 300, T0 + 30 + 300, { q: 12, dw: 9 });
check("the next notice after 5 minutes", ev.length === 1 && ev[0].kind === "notice" && ev[0].notice.id !== n1.id, kinds(ev));
check("tables still offer a barista with the bar behind (unchanged rule)", r.candidates({ id: "a-y", type: "clear_tables", zone: "seat_a", to: "Ben" }, T0 + 400).join(",") === "Ben,Chong,Dina");

// ---------- tables versus queue for the one spare person ----------
// Someone already standing with no seat: tables first.
r = LancarRules.create({ crew });
ev = feed(r, T0, T0 + 30, { q: 12, dw: 2, standing: 2, freeA: 0, dirtyA: 4, freeB: 0, dirtyB: 0 });
let byType = {};
ev.filter((e) => e.kind === "alert").forEach((e) => { byType[e.alert.type] = e.alert; });
check("someone standing: the floater goes to the tables", byType.clear_tables && byType.clear_tables.to === "Ben", byType.clear_tables && byType.clear_tables.to);
check("...and the queue gets a notice, not a barista", !byType.take_orders && ev.some((e) => e.kind === "notice"), kinds(ev));
// Nobody standing yet (one clean table left): queue first.
r = LancarRules.create({ crew });
ev = feed(r, T0, T0 + 30, { q: 12, dw: 2, standing: 0, freeA: 1, dirtyA: 4, freeB: 0, dirtyB: 0 });
byType = {};
ev.filter((e) => e.kind === "alert").forEach((e) => { byType[e.alert.type] = e.alert; });
check("nobody standing: the floater goes to the queue", byType.take_orders && byType.take_orders.to === "Ben", byType.take_orders && byType.take_orders.to);
check("...and the tables go to a barista", byType.clear_tables && byType.clear_tables.to === "Chong", byType.clear_tables && byType.clear_tables.to);
check("one alert per person at a time", new Set(r.open().map((a) => a.to)).size === r.open().length, r.open().map((a) => a.to).join(","));

// ---------- never empty the bar; the queue can be re-alerted sooner ----------
r = LancarRules.create({ crew });
ev = feed(r, T0, T0 + 30, { dw: 2, standing: 0, freeA: 0, dirtyA: 3, freeB: 1, dirtyB: 0 });
const tA = ev.find((e) => e.kind === "alert");
r.ack(tA.alert.id, "Chong", T0 + 38); // the floater was busy; Chong went instead
ev = feed(r, T0 + 40, T0 + 80, { dw: 2, standing: 0, freeA: 0, dirtyA: 3, freeB: 0, dirtyB: 3 });
const tB = ev.find((e) => e.kind === "alert" && e.alert.zone === "seat_b");
check("the second table zone goes to the floater, not the other barista", tB && tB.alert.to === "Ben", tB && tB.alert.to);
check("while Chong is away, Dina is not offered", r.candidates(tB.alert, T0 + 80).indexOf("Dina") < 0, r.candidates(tB.alert, T0 + 80).join(","));
r = LancarRules.create({ crew });
ev = feed(r, T0, T0 + 30, { q: 12, dw: 2 });
r.ack(ev[0].alert.id, "Ben", T0 + 38);
ev = feed(r, T0 + 40, T0 + 38 + 178, { q: 12, dw: 2 });
check("after an answered queue alert, nothing for 3 minutes", ev.length === 0, kinds(ev));
ev = feed(r, T0 + 38 + 180, T0 + 38 + 180, { q: 12, dw: 2 });
check("the queue can send the floater out again after 3 minutes", ev.length === 1 && ev[0].kind === "alert" && ev[0].alert.to === "Ben", kinds(ev));

// ---------- sweep: missed alerts with no message arriving ----------
r = LancarRules.create({ crew });
ev = feed(r, T0, T0 + 30, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 });
const ta = ev[0] && ev[0].alert;
check("a clear_tables alert is raised", ta && ta.type === "clear_tables" && ta.zone === "seat_a" && ta.basis === "threshold", kinds(ev));
check("sweep before 30 s marks nothing", r.sweep(T0 + 30 + 29).length === 0);
const sw = r.sweep(T0 + 30 + 30);
check("sweep after 30 s marks the alert missed", sw.length === 1 && sw[0].kind === "missed" && sw[0].id === ta.id, JSON.stringify(sw));
check("sweep closes the alert", r.open().length === 0 && r.sweep(T0 + 100).length === 0);
// The same as onZoneState would have done: the next alert for the zone goes to someone else.
ev = feed(r, T0 + 62, T0 + 100, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 });
const next = ev.find((e) => e.kind === "alert");
check("after a sweep miss the next alert skips the person who did not answer", next && next.alert.to === "Chong", next && next.alert.to);
check("...and its who_why says so", next && next.alert.who_why === "Ben did not answer the last alert and Aina stays on the till, so a barista goes. Drinks slow down while Chong is away.", next && next.alert.who_why);
// sweep and onZoneState agree on the same timeline
const viaMsg = LancarRules.create({ crew }), viaSweep = LancarRules.create({ crew });
feed(viaMsg, T0, T0 + 30, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 });
feed(viaSweep, T0, T0 + 30, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 });
const m1 = viaMsg.onZoneState(msg(T0 + 60, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 })).filter((e) => e.kind === "missed");
const m2 = viaSweep.sweep(T0 + 60);
check("sweep returns the same missed events as a message would", JSON.stringify(m1) === JSON.stringify(m2), JSON.stringify(m2));

// ---------- opts.unknown ----------
r = LancarRules.create({ crew });
ev = feed(r, T0, T0 + 120, { q: 12, dw: 2 }, { unknown: { queue: true } });
check("an unknown queue raises no alert", ev.length === 0, kinds(ev));
ev = feed(r, T0, T0 + 120, { q: 12, dw: 9 }, { unknown: { queue: true } });
check("an unknown queue raises no notice", ev.length === 0, kinds(ev));
ev = feed(r, T0 + 122, T0 + 150, { q: 12, dw: 2 });
check("once trusted again the hold starts afresh", ev.length === 0, kinds(ev));
ev = feed(r, T0 + 152, T0 + 152, { q: 12, dw: 2 });
check("...and the alert follows after 30 s of trusted readings", ev.length === 1 && ev[0].alert.type === "take_orders", kinds(ev));
const openQ = ev[0].alert;
ev = feed(r, T0 + 154, T0 + 154, { q: 2, dw: 2 }, { unknown: { queue: true } });
check("an unknown zone's numbers do not resolve its open alert", ev.length === 0 && r.open().some((a) => a.id === openQ.id), kinds(ev));
ev = feed(r, T0 + 156, T0 + 156, { q: 2, dw: 2 });
check("trusted numbers resolve it", ev.length === 1 && ev[0].kind === "resolved" && ev[0].id === openQ.id, kinds(ev));
r = LancarRules.create({ crew });
feed(r, T0, T0 + 30, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 });
ev = feed(r, T0 + 32, T0 + 60, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 }, { unknown: { seat_a: true } });
check("an unknown zone still has its unanswered alert marked missed", ev.some((e) => e.kind === "missed"), kinds(ev));
ev = feed(r, T0 + 62, T0 + 200, { dw: 2, standing: 1, freeA: 0, dirtyA: 3 }, { unknown: { seat_a: true } });
check("no new alert for an unknown seating zone", ev.length === 0, kinds(ev));

// ---------- outlook() ----------
r = LancarRules.create({ crew });
let o = r.outlook();
check("no readings: no outlook", o.queue_spill_min === null && o.tables_out_min === null && o.queue_per_min === null && o.free_per_min === null, JSON.stringify(o));
// Queue rising 1 a minute from 0 at 09:00, clean tables falling 1 every 2 minutes from 11.
const rising = (s) => ({ q: Math.floor((s - T0) / 60), dw: 2, freeA: 6 - Math.floor((s - T0) / 240), freeB: 5 - Math.floor((s - T0 + 120) / 240) });
feed(r, T0, T0 + 120, rising);
o = r.outlook();
check("under 5 minutes of readings: no trend yet", o.queue_per_min === null && o.queue_spill_min === null, JSON.stringify(o));
r = LancarRules.create({ crew });
feed(r, T0, T0 + 360, rising);
o = r.outlook();
check("queue trend is about 1 a minute", Math.abs(o.queue_per_min - 1) <= 0.1, o.queue_per_min);
// 6 now and 9 is past the door: 3 / (a slope a shade under 1 on a staircase), rounded up
check("queue spill minutes from the trend: 3 to 4", o.queue_spill_min >= 3 && o.queue_spill_min <= 4, JSON.stringify(o));
check("clean tables falling about 0.5 a minute", Math.abs(o.free_per_min + 0.5) <= 0.1, o.free_per_min);
check("tables run out in about 9/0.5 = 18 minutes", o.tables_out_min >= 17 && o.tables_out_min <= 19, o.tables_out_min);
r = LancarRules.create({ crew });
feed(r, T0, T0 + 360, { q: 10, dw: 2, freeA: 0, freeB: 0 });
o = r.outlook();
check("already happened: 0", o.queue_spill_min === 0 && o.tables_out_min === 0, JSON.stringify(o));
r = LancarRules.create({ crew });
feed(r, T0, T0 + 360, { q: 3, dw: 2 });
o = r.outlook();
check("flat: null", o.queue_spill_min === null && o.tables_out_min === null && o.queue_per_min === 0, JSON.stringify(o));
r = LancarRules.create({ crew });
feed(r, T0, T0 + 360, (s) => ({ q: s < T0 + 300 ? 2 : 3, dw: 2 }));
o = r.outlook();
check("a spill further than 30 minutes away is null", o.queue_spill_min === null, JSON.stringify(o));

// ---------- predictive ----------
function firstQueueAlert(predictive) {
  const rr = LancarRules.create({ crew, predictive });
  for (let s = T0; s <= T0 + 900; s += 2) {
    const ev2 = rr.onZoneState(msg(s, rising(s)));
    const a = ev2.find((e) => e.kind === "alert" && e.alert.type === "take_orders");
    if (a) return Object.assign({ at: s, q: rising(s).q }, a.alert);
  }
  return null;
}
const thr = firstQueueAlert(false), pred = firstQueueAlert(true);
check("threshold-only waits for the queue to pass the door", thr && thr.q > 8 && thr.basis === "threshold", thr && thr.q);
check("predictive alerts earlier, before the queue passes the door", pred && pred.at < thr.at && pred.q <= 8, pred && pred.q + " at " + pred.t);
check("an early alert carries basis trend and in_min", pred && pred.basis === "trend" && typeof pred.in_min === "number" && pred.in_min > 0, pred && JSON.stringify({ basis: pred.basis, in_min: pred.in_min }));
check("an early alert's why gives the minutes", pred && /^Queue is \d+ and past the door in about \d+ minutes?, growing by about [\d.]+ a minute\. The bar has (no drinks|\d+ drinks?) waiting and can take more orders$/.test(pred.why), pred && pred.why);
// An early alert is not withdrawn on the next reading just because the queue is still short.
const rp = LancarRules.create({ crew, predictive: true });
let raised = null, resolvedEarly = false;
for (let s = T0; s <= T0 + 900 && !resolvedEarly; s += 2) {
  rp.onZoneState(msg(s, rising(s))).forEach((e) => {
    if (e.kind === "alert" && e.alert.type === "take_orders") raised = e.alert;
    if (e.kind === "resolved" && raised && e.id === raised.id && rising(s).q <= 8) resolvedEarly = true;
  });
  if (raised && s > LancarRules.seconds(raised.t) + 20) break;
}
check("an early alert stays up while the trend still points at a spill", raised && !resolvedEarly);

// ---------- runs.js ----------
check("a crew_order_point arm runs the queue habit with no Lancar", LancarRuns.ARMS.some((x) => x.id === "crew_order_point" && x.roundOrders === true && !x.alerts));
check("runs KEYS include turned_away and lost", LancarRuns.KEYS.indexOf("turned_away") >= 0 && LancarRuns.KEYS.indexOf("lost") >= 0, LancarRuns.KEYS.join(","));
const rc = JSON.parse(fs.readFileSync(path.join(root, "web", "data", "forecast.json"), "utf8")).rows.filter((x) => x.date === "2026-12-09" && x.scenario === "base");
const base = { seed: 1, minutes: 180, scenario: "rush", alerts: true, ackDelayS: 8, rateCurve: rc, rounds: true };
const plain = LancarRuns.runOne(base);
check("runOne is deterministic", JSON.stringify(LancarRuns.runOne(base)) === JSON.stringify(plain));
check("runOne passes predictive through", JSON.stringify(LancarRuns.runOne(Object.assign({ predictive: true }, base))) !== JSON.stringify(plain));
const viaLane = LancarRuns.runOne(Object.assign({ link: ctx.LancarLink.PRESETS.lane }, base));
check("the fast link gives the same run as no link", LancarRuns.KEYS.every((k) => viaLane[k] === plain[k]), JSON.stringify(viaLane));
const viaShared = LancarRuns.runOne(Object.assign({ link: ctx.LancarLink.PRESETS.shared }, base));
check("the shared link still runs", Number.isFinite(viaShared.lost) && viaShared.link_dropped_share > 0, JSON.stringify({ lost: viaShared.lost, dropped: viaShared.link_dropped_share }));

// ---------- the till person may clear tables while the queue is short ----------
const TABLES_OUT = { standing: 2, freeA: 0, dirtyA: 4, freeB: 0, dirtyB: 0 };
function firstTables(opts, o) {
  const rules = LancarRules.create(Object.assign({ crew }, opts));
  const e = feed(rules, T0, T0 + 60, Object.assign({}, TABLES_OUT, o)).filter((x) => x.kind === "alert" && x.alert.type === "clear_tables")[0];
  return { alert: e && e.alert, rules };
}
check("TILL_SPARE_AT is exported", LancarRules.TILL_SPARE_AT === 4, LancarRules.TILL_SPARE_AT);
let tp = firstTables({}, { q: 2, dw: 9 });
check("without the arrangement the till person is never sent", tp.alert && tp.alert.to === "Ben" && !tp.alert.pause_counter, tp.alert && tp.alert.to);
tp = firstTables({ tillSpareAt: 4 }, { q: 2, dw: 9 });
check("bar loaded and a short queue: the till person goes and the counter pauses", tp.alert && tp.alert.to === "Aina" && tp.alert.pause_counter === true, tp.alert && tp.alert.to);
check("the reason says the counter pauses and who stays", tp.alert && tp.alert.who_why === "Aina is on the till and only 2 are queueing, so the counter pauses and Chong, Dina and Ben stay on the bar.", tp.alert && tp.alert.who_why);
check("the till person is a candidate for that alert only", tp.rules.candidates(tp.alert, T0 + 60)[0] === "Aina" && tp.rules.candidates({ id: "a-q", type: "take_orders", zone: "queue", to: "Ben" }, T0 + 60).indexOf("Aina") < 0);
tp = firstTables({ tillSpareAt: 4 }, { q: 2, dw: 1 });
check("bar has room: the floater goes first and the counter stays open", tp.alert && tp.alert.to === "Ben" && !tp.alert.pause_counter, tp.alert && tp.alert.to);
tp = firstTables({ tillSpareAt: 4 }, { q: 6, dw: 9 });
check("a queue longer than the limit keeps the till person at the till", tp.alert && tp.alert.to === "Ben" && !tp.alert.pause_counter, tp.alert && tp.alert.to);
// Baristas take turns: after Chong has been, the next barista alert goes to Dina.
const turnCrew = crew.filter((p) => p.role !== "floater");
const tr = LancarRules.create({ crew: turnCrew, tillSpareAt: 4 });
let te = feed(tr, T0, T0 + 60, Object.assign({ q: 9, dw: 1 }, TABLES_OUT)).filter((x) => x.kind === "alert" && x.alert.type === "clear_tables")[0];
check("no floater and a long queue: a barista goes", te && te.alert.to === "Chong", te && te.alert.to);
tr.ack(te.alert.id, "Chong", T0 + 70);
te = feed(tr, T0 + 72, T0 + 1200, Object.assign({ q: 9, dw: 1 }, TABLES_OUT)).filter((x) => x.kind === "alert" && x.alert.type === "clear_tables")[0];
check("the next time the other barista goes", te && te.alert.to === "Dina", te && te.alert.to);

console.log(failed === 0 ? "\nALL CHECKS PASSED" : "\n" + failed + " CHECK(S) FAILED");
process.exit(failed === 0 ? 0 : 1);
