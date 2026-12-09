// A whole trading day with and without Lancar running the air-conditioning, on the same customers.
// Run from the repo root: node web/tests/run-energy-day.js
// Writes results/energy-day.json. kWh only: ringgit and CO2 need a sourced tariff and grid factor
// in benefit/assumptions.csv first.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
const ctx = { console, Math, Date, JSON };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ["js/rng.js", "js/bus.js", "js/sim.js", "standin/energy.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, "web", f), "utf8"), ctx, { filename: f });
}

const forecast = JSON.parse(fs.readFileSync(path.join(root, "web", "data", "forecast.json"), "utf8"));
const rateCurve = forecast.rows.filter((r) => r.date === "2026-12-09" && r.scenario === "base");
const START_S = 6 * 3600, HOURS = 15;         // 06:00 to 21:00, the hours the forecast covers
const STEPS = HOURS * 60 * 30;                // one step is 2 simulated seconds
const PLAN_EVERY = 15, LOG_KEEP = 35 * 30;    // the same cadence as the energy panel on the page
const WARM_C = 26;                            // a zone with people in it above this counts as too warm
const seeds = Array.from({ length: 30 }, (_, i) => i + 1);

function runDay(seed, lancarOn) {
  // one order in three comes in on the app, as on the page
  const sim = ctx.LancarSim.create({ seed, rateCurve, startS: START_S, crew: ctx.LancarSim.defaultCrew(START_S), onlineShare: ctx.LancarSim.APP_SHARE });
  const closed = {}, log = [];
  const count = { close: 0, reopen: 0, eco: 0, off: 0, on: 0, precool: 0 };
  let closedSteps = 0, warmPersonMin = 0;
  for (let i = 0; i < STEPS; i++) {
    sim.step();
    const msg = sim.zoneState();
    log.push(msg);
    if (log.length > LOG_KEEP) log.shift();
    if (closed.seat_b) closedSteps++;
    const people = {};
    msg.zones.forEach((z) => { people[z.id] = z.people; });
    msg.sensors.forEach((s) => { if (s.temp_c > WARM_C) warmPersonMin += (people[s.zone] || 0) / 30; });
    if (!lancarOn || (i + 1) % PLAN_EVERY) continue;
    for (const a of ctx.LancarEnergy.plan(log, rateCurve, { closed }) || []) {
      if (a.action === "close") { sim.setZoneOpen(a.zone, false); closed[a.zone] = true; }
      else if (a.action === "reopen" || a.action === "precool") { sim.setZoneOpen(a.zone, true); closed[a.zone] = false; sim.setAc(a.zone, "on", a.setpoint_c); }
      else if (a.action === "eco") sim.setAc(a.zone, "eco", a.setpoint_c);
      else if (a.action === "off") sim.setAc(a.zone, "off");
      else if (a.action === "on") sim.setAc(a.zone, "on", a.setpoint_c);
      count[a.action] = (count[a.action] || 0) + 1;
    }
  }
  const m = sim.metrics();
  return {
    seed, kwh: m.kwh, kwh_as_run_today: m.kwh_baseline,
    saved_kwh: Math.round((m.kwh_baseline - m.kwh) * 100) / 100,
    saved_pct: Math.round(1000 * (m.kwh_baseline - m.kwh) / m.kwh_baseline) / 10,
    served: m.served, walkouts: m.walkouts, standing_min: m.standing_min,
    seating_b_closed_hours: Math.round(closedSteps / 1800 * 10) / 10,
    warm_person_min: Math.round(warmPersonMin * 10) / 10,
    actions: count
  };
}

function median(rows, k) {
  const v = rows.map((r) => r[k]).sort((a, b) => a - b), mid = (v.length - 1) / 2;
  return Math.round((v[Math.floor(mid)] + v[Math.ceil(mid)]) / 2 * 100) / 100;
}
function summary(rows, keys) {
  const out = {};
  keys.forEach((k) => { const v = rows.map((r) => r[k]); out[k] = { median: median(rows, k), min: Math.min(...v), max: Math.max(...v) }; });
  return out;
}

const off = seeds.map((s) => runDay(s, false));
const on = seeds.map((s) => runDay(s, true));
const KEYS = ["kwh", "kwh_as_run_today", "saved_kwh", "saved_pct", "served", "walkouts", "standing_min", "seating_b_closed_hours", "warm_person_min"];
const out = {
  source: "simulated",
  what: "One trading day, 06:00 to 21:00, 30 seeded runs. Each seed is one fixed list of customers, run twice: " +
    "every air-conditioning unit left on at 24 °C all day (how the shop runs today), and Lancar's energy rules deciding by zone.",
  engine: ctx.LancarEnergy.STANDIN ? "stand-in rules (web/standin/energy.js), to be replaced by the energy owner's engine" : "energy engine",
  arrivals: "hourly orders from web/data/forecast.json (" + forecast.source + "), Wednesday, normal day",
  assumptions: [
    "The air-conditioning power per zone and mode is set by hand in web/js/sim.js; it is not measured from a real unit.",
    "The baseline is every unit on at 24 °C for the whole day.",
    "No live crew alerts in these runs; the crew walks the tables every 10 minutes.",
    "A zone with people in it above " + WARM_C + " °C counts as too warm (warm_person_min, in person-minutes).",
    "kWh only. Ringgit and CO2 are not worked out until a tariff and a grid emission factor with sources are in benefit/assumptions.csv."
  ],
  how_to_read: "saved_kwh and saved_pct are the result. walkouts, standing_min and warm_person_min are the cost check: " +
    "compare them between the two arms to see whether closing Seating B hurt customers.",
  summary: { all_units_on: summary(off, KEYS), lancar: summary(on, KEYS) },
  seeds_where_lancar_had_more_walkouts: on.filter((r, i) => r.walkouts > off[i].walkouts).length,
  runs: { all_units_on: off, lancar: on }
};
fs.writeFileSync(path.join(root, "results", "energy-day.json"), JSON.stringify(out, null, 1) + "\n");
console.log(("median of " + seeds.length + " seeds").padEnd(26) + "all units on".padEnd(16) + "lancar");
for (const k of KEYS) console.log(k.padEnd(26) + String(out.summary.all_units_on[k].median).padEnd(16) + out.summary.lancar[k].median);
console.log("seeds where Lancar had more walk-outs: " + out.seeds_where_lancar_had_more_walkouts + " of " + seeds.length);
console.log("wrote results/energy-day.json");
