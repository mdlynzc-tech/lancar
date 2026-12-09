// Headless checks for the floor manager that asks the forecast (opts.askForecast in web/js/rules.js).
// Run from the repo root: node web/tests/check-forecast-ask.js
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const crypto = require("crypto");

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
function feed(rules, from, to, o) {
  const out = [];
  for (let s = from; s <= to; s += 2) rules.onZoneState(msg(s, typeof o === "function" ? o(s) : o)).forEach((e) => out.push(Object.assign({ at: s }, e)));
  return out;
}
const T0 = 9 * 3600;
const crew = LancarSim.defaultCrew();
const tableAlerts = (ev) => ev.filter((e) => e.kind === "alert" && e.alert.type === "clear_tables");
const asks = (ev) => ev.filter((e) => e.kind === "ask");
// A forecast that says `perHour` arrivals an hour, whatever the time.
const flat = (perHour) => ({ aheadMin: 10, sitInShare: 0.5, margin: 0, expected: (now, ahead) => perHour * ahead / 60 });

// ---------- option off: the same decisions as today ----------
// Seed 2001 (training range), rush morning, 180 minutes, app share 0.33, the page's till setting. The
// event stream was recorded from the rules before the option existed (commit aae7289).
const forecast = JSON.parse(fs.readFileSync(path.join(root, "web", "data", "forecast.json"), "utf8"));
const rateCurve = forecast.rows.filter((r) => r.date === "2026-12-09" && r.scenario === "base");
const TODAY = { events: 10, sha: "a15d6e2639a04e35322e6df4091ea2aa18d7918ad167e94aead62a127ee0645f" };
function stream(extra) {
  const log = [], orig = LancarRules.create;
  LancarRules.create = (o) => {
    const r = orig(Object.assign({}, o, extra));
    const on = r.onZoneState;
    r.onZoneState = (m, c) => { const ev = on(m, c); if (ev.length) log.push([m.t, ev]); return ev; };
    return r;
  };
  try { LancarRuns.runOne({ seed: 2001, minutes: 180, scenario: "rush", alerts: true, tillSpareAt: 4, ackDelayS: 8, rateCurve, rounds: true, onlineShare: 0.33, fm: "off" }); }
  finally { LancarRules.create = orig; }
  const s = JSON.stringify(log);
  return { events: log.reduce((a, x) => a + x[1].length, 0), sha: crypto.createHash("sha256").update(s).digest("hex"), log };
}
const off = stream({});
check("option off: event stream identical to today's rule on morning 2001", off.sha === TODAY.sha && off.events === TODAY.events, off.events + " events " + off.sha.slice(0, 12));
const offNull = stream({ askForecast: null });
check("askForecast: null is the same as not given", offNull.sha === TODAY.sha, offNull.sha.slice(0, 12));
const on = stream({ askForecast: { aheadMin: 10, sitInShare: LancarSim.DINE_IN_SHARE, expected: LancarRules.forecastArrivals(rateCurve) } });
check("option on: the forecast is asked on morning 2001", on.log.some(([, ev]) => ev.some((e) => e.kind === "ask" || (e.alert && e.alert.ask))), on.events + " events");

// ---------- the standing guardrail always acts ----------
let r = LancarRules.create({ crew, askForecast: flat(0) }); // the forecast says nobody is coming
let ev = feed(r, T0, T0 + 40, { dirtyA: 3, freeA: 3, freeB: 5, standing: 1 });
check("someone standing with no seat: Lancar sends, forecast or not", tableAlerts(ev).length === 1 && asks(ev).length === 0, JSON.stringify(ev.map((e) => e.kind)));
check("a guardrail send carries no ask and today's reason", tableAlerts(ev)[0] && !tableAlerts(ev)[0].alert.ask && /waiting for a seat/.test(tableAlerts(ev)[0].alert.why), tableAlerts(ev)[0] && tableAlerts(ev)[0].alert.why);
// Standing during a wait: acts at once.
r = LancarRules.create({ crew, askForecast: flat(0) });
ev = feed(r, T0, T0 + 34, { dirtyA: 3, freeA: 3, freeB: 5 });
ev = ev.concat(feed(r, T0 + 36, T0 + 40, { dirtyA: 3, freeA: 3, freeB: 5, standing: 2 }));
check("someone starts standing during a wait: Lancar sends straight away", asks(ev).length === 1 && tableAlerts(ev).length === 1 && tableAlerts(ev)[0].at === T0 + 36, ev.map((e) => e.kind + "@" + (e.at - T0)).join(","));

// ---------- the 30 s hold still applies ----------
r = LancarRules.create({ crew, askForecast: flat(120) });
ev = feed(r, T0, T0 + 28, { dirtyA: 3, freeA: 0, freeB: 1 });
check("nothing is asked before the zone has been worth clearing for 30 s", ev.length === 0, ev.length);

// ---------- plenty of clean tables: wait ----------
r = LancarRules.create({ crew, askForecast: flat(48) }); // 8 arrivals in 10 min, 4 sit in
ev = feed(r, T0, T0 + 40, { dirtyA: 3, freeA: 3, freeB: 5 });
const w = asks(ev)[0];
check("8 clean tables for about 4 sit-in customers: wait", asks(ev).length === 1 && tableAlerts(ev).length === 0 && w.ask.decision === "wait", w && w.ask.why);
check("the wait reason says what was asked and answered", w && w.ask.why === "Asked the forecast: about 4 sit-in customers in the next 10 min, 8 clean tables. Wait", w && w.ask.why);

// ---------- few clean tables against what is coming: send ----------
r = LancarRules.create({ crew, askForecast: flat(72) }); // 12 arrivals, 6 sit in
ev = feed(r, T0, T0 + 40, { dirtyA: 4, freeA: 1, freeB: 1 });
const s = tableAlerts(ev)[0];
check("2 clean tables for about 6 sit-in customers: send", s && s.alert.zone === "seat_a" && s.alert.ask && s.alert.ask.decision === "send", s && s.alert.ask && s.alert.ask.why);
check("the send reason names the zone", s && s.alert.ask.why === "Asked the forecast: about 6 sit-in customers in the next 10 min, 2 clean tables. Clear Seating A", s && s.alert.ask.why);
check("margin: 4 clean tables, about 4 coming, 1 kept spare: send", (() => {
  const rr = LancarRules.create({ crew, askForecast: Object.assign(flat(48), { margin: 1 }) });
  const e2 = tableAlerts(feed(rr, T0, T0 + 40, { dirtyA: 3, freeA: 2, freeB: 2 }));
  return e2.length === 1 && /\(1 kept spare\)\. Clear Seating A$/.test(e2[0].alert.ask.why);
})());

// ---------- the number shown is the one decided on, to one decimal ----------
r = LancarRules.create({ crew, askForecast: flat(41) }); // 41 an hour: 6.83 in 10 min, 3.42 sit in
ev = feed(r, T0, T0 + 40, { dirtyA: 3, freeA: 2, freeB: 1 });
const dec = tableAlerts(ev)[0];
check("about 3.4 coming and 3 clean tables: send, and the reason says 3.4", dec && dec.alert.ask.expected === 3.4 && dec.alert.ask.why === "Asked the forecast: about 3.4 sit-in customers in the next 10 min, 3 clean tables. Clear Seating A", dec && dec.alert.ask.why);
r = LancarRules.create({ crew, askForecast: flat(0) });
ev = feed(r, T0, T0 + 40, { dirtyA: 3, freeA: 3, freeB: 5 });
check("nobody expected: hardly any, wait", asks(ev)[0] && asks(ev)[0].ask.expected === 0 && /hardly any sit-in customers/.test(asks(ev)[0].ask.why), asks(ev)[0] && asks(ev)[0].ask.why);

// ---------- a seating camera unknown: hold without asking ----------
// Seating B's camera is blocked and its last count (1 clean) is frozen; Seating A has 3 dirty tables and none clean.
// Without the hold both would clear: about 6 coming against 1 clean table, and today's trigger holds.
for (const opt of [{ askForecast: flat(72) }, { forecastBrake: { aheadMin: 10, sitInShare: 0.5, expected: (n, a) => 72 * a / 60 } }]) {
  const rr = LancarRules.create(Object.assign({ crew }, opt)), out = [];
  for (let sec = T0; sec <= T0 + 200; sec += 2) rr.onZoneState(msg(sec, { dirtyA: 3, freeA: 0, freeB: 1 }), { unknown: { seat_b: true } }).forEach((e) => out.push(e));
  const name = opt.askForecast ? "forecast" : "brake";
  check(name + ": Seating B unknown, Seating A dirty, nobody standing: no ask, no job, no wait row", out.length === 0, out.map((e) => e.kind).join());
}
for (const opt of [{ askForecast: flat(72) }, { forecastBrake: { aheadMin: 10, sitInShare: 0.5, expected: (n, a) => 72 * a / 60 } }]) {
  const rr = LancarRules.create(Object.assign({ crew }, opt)), out = [];
  for (let sec = T0; sec <= T0 + 40; sec += 2) rr.onZoneState(msg(sec, { dirtyA: 3, freeA: 0, freeB: 1 })).forEach((e) => out.push(e));
  check((opt.askForecast ? "forecast" : "brake") + ": the same counts with both cameras seen: Lancar sends", tableAlerts(out).length === 1, out.map((e) => e.kind).join());
}
const rs = LancarRules.create({ crew, askForecast: flat(0) }), outS = [];
for (let sec = T0; sec <= T0 + 40; sec += 2) rs.onZoneState(msg(sec, { dirtyA: 3, freeA: 0, freeB: 5, standing: 1 }), { unknown: { seat_b: true } }).forEach((e) => outS.push(e));
check("Seating B unknown but someone standing: Lancar still sends, without asking", tableAlerts(outS).length === 1 && !tableAlerts(outS)[0].alert.ask, outS.map((e) => e.kind).join());

// ---------- the wait lasts 60 s, or until the zone's counts change ----------
r = LancarRules.create({ crew, askForecast: flat(48) });
ev = feed(r, T0, T0 + 200, { dirtyA: 3, freeA: 3, freeB: 5 });
const at = asks(ev).map((e) => e.at - T0);
check("same counts: asked at 30 s, then every 60 s", JSON.stringify(at) === "[30,90,150]", JSON.stringify(at));
r = LancarRules.create({ crew, askForecast: flat(48) });
ev = feed(r, T0, T0 + 80, (sec) => (sec < T0 + 50 ? { dirtyA: 3, freeA: 3, freeB: 5 } : { dirtyA: 4, freeA: 3, freeB: 5 }));
const at2 = asks(ev).map((e) => e.at - T0);
check("a fourth dirty table at 50 s: asked again at once", JSON.stringify(at2) === "[30,50]", JSON.stringify(at2));
r = LancarRules.create({ crew, askForecast: flat(48) });
ev = feed(r, T0, T0 + 80, (sec) => (sec < T0 + 60 ? { dirtyA: 3, freeA: 3, freeB: 5, q: 2 } : { dirtyA: 3, freeA: 3, freeB: 5, q: 6 }));
check("a change elsewhere (the queue) does not end the wait", JSON.stringify(asks(ev).map((e) => e.at - T0)) === "[30]", JSON.stringify(asks(ev).map((e) => e.at - T0)));
ev = feed(r, T0 + 82, T0 + 100, { dirtyA: 3, freeA: 0, freeB: 1 });
check("after the counts change the answer can turn to send", tableAlerts(ev).length === 1 && tableAlerts(ev)[0].alert.ask.decision === "send", ev.map((e) => e.kind).join(","));

// ---------- the forecast function uses the hourly rows only ----------
const rows = [{ hour: 8, orders: 60 }, { hour: 9, orders: 120 }];
const f = LancarRules.forecastArrivals(rows);
check("10 minutes inside 08:00: 60 an hour gives 10", Math.abs(f(8 * 3600, 10) - 10) < 1e-9, f(8 * 3600, 10));
check("10 minutes across 09:00: 5 + 10 = 15", Math.abs(f(9 * 3600 - 300, 10) - 15) < 1e-9, f(9 * 3600 - 300, 10));
check("an hour with no row counts as none", f(11 * 3600, 10) === 0, f(11 * 3600, 10));
// Surge: a rush scenario adds arrivals to the simulation, never to the rows.
const fc = LancarRules.forecastArrivals(rateCurve), before = fc(9 * 3600, 10);
const sim = LancarSim.create({ seed: 2001, rateCurve, onlineShare: 0.33 });
for (let i = 0; i < 300; i++) sim.step();
sim.scenario("rush");
for (let i = 0; i < 300; i++) sim.step();
check("a Sudden rush raises the simulation's pace", sim.state().rate_multiplier > 1, sim.state().rate_multiplier);
check("...and leaves the forecast's answer as it was", fc(9 * 3600, 10) === before, before);
check("the sit-in share is the simulation's constant", LancarSim.DINE_IN_SHARE === 0.5, LancarSim.DINE_IN_SHARE);

// ---------- log fields are additive ----------
const BASE_KEYS = ["id", "type", "zone", "to", "why", "t", "who_why", "basis"];
check("a send keeps every field an alert had, with ask added", s && BASE_KEYS.every((k) => k in s.alert) && Object.keys(s.alert).filter((k) => BASE_KEYS.indexOf(k) < 0).join() === "ask", s && Object.keys(s.alert).join());
check("a send keeps today's reason in why", s && s.alert.why === "4 dirty tables, 2 clean tables left", s && s.alert.why);
const ASK_KEYS = ["id", "t", "zone", "question", "ahead_min", "expected", "clean_tables", "dirty_tables", "margin", "decision", "why"];
check("an ask record has the question, the answer and the decision", w && JSON.stringify(Object.keys(w.ask)) === JSON.stringify(ASK_KEYS) && w.ask.question === "How many sit-in customers are coming in the next 10 min?" && w.ask.expected === 4, w && JSON.stringify(w.ask));
check("option off: no ask events and no ask field anywhere", !off.log.some(([, e]) => e.some((x) => x.kind === "ask" || (x.alert && "ask" in x.alert))));

// ---------- the brake: today's trigger, the forecast can only make Lancar wait ----------
const brk = (perHour) => ({ aheadMin: 10, sitInShare: 0.5, expected: (now, ahead) => perHour * ahead / 60 });
const offB = stream({ forecastBrake: null });
check("brake off: event stream identical to today's rule", offB.sha === TODAY.sha, offB.sha.slice(0, 12));
r = LancarRules.create({ crew, forecastBrake: brk(0) });
ev = feed(r, T0, T0 + 120, { dirtyA: 3, freeA: 3, freeB: 5 });
check("brake: 8 clean tables, nothing asked (today's trigger does not hold)", ev.length === 0, ev.length);
r = LancarRules.create({ crew, forecastBrake: brk(0) });
ev = feed(r, T0, T0 + 40, { dirtyA: 3, freeA: 1, freeB: 0, standing: 1 });
check("brake: someone standing, Lancar sends without asking", tableAlerts(ev).length === 1 && !tableAlerts(ev)[0].alert.ask && asks(ev).length === 0);
r = LancarRules.create({ crew, forecastBrake: brk(6) }); // 1 arrival in 10 min, 0.5 sit in
ev = feed(r, T0, T0 + 100, { dirtyA: 3, freeA: 1, freeB: 0 });
check("brake: 1 clean table, under one sit-in customer expected: wait, asked again after 60 s", tableAlerts(ev).length === 0 && JSON.stringify(asks(ev).map((e) => e.at - T0)) === "[30,90]", asks(ev).map((e) => e.at - T0).join());
check("brake: the wait reason", asks(ev)[0] && asks(ev)[0].ask.why === "Asked the forecast: fewer than one sit-in customer in the next 10 min, 1 clean table. Wait", asks(ev)[0] && asks(ev)[0].ask.why);
r = LancarRules.create({ crew, forecastBrake: brk(48) });
ev = feed(r, T0, T0 + 40, { dirtyA: 3, freeA: 1, freeB: 0 });
const bs = tableAlerts(ev)[0];
check("brake: about 4 expected, 1 clean table: sends at 30 s, as today", bs && bs.at === T0 + 30 && bs.alert.ask.decision === "send" && bs.alert.why === "3 dirty tables, 1 clean table left", bs && bs.alert.why);
check("brake: the send reason", bs && bs.alert.ask.why === "Asked the forecast: about 4 sit-in customers in the next 10 min, 1 clean table. Clear Seating A", bs && bs.alert.ask.why);

// ---------- the default in the run scripts: the page's floor manager ----------
const runBase = { seed: 2001, minutes: 180, scenario: "rush", alerts: true, tillSpareAt: 4, ackDelayS: 8, rateCurve, rounds: true, onlineShare: 0.33 };
const dflt = JSON.stringify(LancarRuns.runOne(runBase));
check("runOne with no fm runs the forecast-asking floor manager", dflt === JSON.stringify(LancarRuns.runOne(Object.assign({ fm: "forecast" }, runBase))) && dflt !== JSON.stringify(LancarRuns.runOne(Object.assign({ fm: "off" }, runBase))));
check("runOne fm: brake runs the brake", JSON.stringify(LancarRuns.runOne(Object.assign({ fm: "brake" }, runBase))) !== dflt);

console.log(failed === 0 ? "\nALL CHECKS PASSED" : "\n" + failed + " CHECK(S) FAILED");
process.exit(failed === 0 ? 0 : 1);
