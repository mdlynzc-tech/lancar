// Where the people are, zone by hour, over one trading day.
// The same shop, forecast and seeds as web/tests/run-energy-day.js, with every zone left open,
// so the grid shows where customers go by themselves. Mean people in each zone, per hour, over 30 days.
// Run from the repo root: node web/next/tools/day_grid.js
// Writes web/next/data/day-grid.js. Changes no other file.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..", "..");
const ctx = { console, Math, Date, JSON };
ctx.window = ctx;
vm.createContext(ctx);
for (const f of ["js/rng.js", "js/bus.js", "js/sim.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, "web", f), "utf8"), ctx, { filename: f });
}

const DATE = "2026-12-09";
const forecast = JSON.parse(fs.readFileSync(path.join(root, "web", "data", "forecast.json"), "utf8"));
const rateCurve = forecast.rows.filter((r) => r.date === DATE && r.scenario === "base");
const START_H = 6, HOURS = 15, STEPS_PER_HOUR = 1800; // one step is 2 simulated seconds
const ZONES = ["queue", "pickup", "seat_a", "seat_b"];
const seeds = Array.from({ length: 30 }, (_, i) => i + 1);

const sum = {};
ZONES.forEach((z) => { sum[z] = new Array(HOURS).fill(0); });
for (const seed of seeds) {
  const sim = ctx.LancarSim.create({ seed, rateCurve, startS: START_H * 3600, crew: ctx.LancarSim.defaultCrew(START_H * 3600) });
  for (let i = 0; i < HOURS * STEPS_PER_HOUR; i++) {
    sim.step();
    const h = Math.floor(i / STEPS_PER_HOUR);
    sim.zoneState().zones.forEach((z) => { if (sum[z.id]) sum[z.id][h] += z.people; });
  }
}
const out = {
  date: DATE, source: "simulated", days: seeds.length,
  note: "Mean number of people in each zone during each hour, over " + seeds.length + " simulated days (seeds 1 to 30) " +
        "driven by the hourly forecast, with every zone left open.",
  hours: Array.from({ length: HOURS }, (_, h) => START_H + h),
  zones: ZONES.map((id) => ({ id, people: sum[id].map((v) => Math.round(10 * v / (seeds.length * STEPS_PER_HOUR)) / 10) }))
};
const file = path.join(root, "web", "next", "data", "day-grid.js");
fs.writeFileSync(file, "/* Written by web/next/tools/day_grid.js. Do not edit by hand. */\nwindow.LancarDayGrid = " + JSON.stringify(out, null, 1) + ";\n");
out.zones.forEach((z) => console.log(z.id.padEnd(7), z.people.join("  ")));
