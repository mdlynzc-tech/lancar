// Headless checks for web/js/sim.js. Run from the repo root: node web/tests/check-sim.js
// Loads the classic scripts into a fake `window` (no DOM), then tests the frozen contract.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const root = path.join(__dirname, "..", "..");
const ctx = { console, Math, Date, JSON, setTimeout, clearTimeout };
ctx.window = ctx;
ctx.globalThis = ctx;
vm.createContext(ctx);
for (const f of ["rng.js", "bus.js", "sim.js"]) {
  vm.runInContext(fs.readFileSync(path.join(root, "web", "js", f), "utf8"), ctx, { filename: f });
}

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  -> " + detail : ""));
  if (!ok) failed++;
}
const sameKeys = (a, b) => JSON.stringify(Object.keys(a).sort()) === JSON.stringify(Object.keys(b).sort());

const { LancarSim, LancarBus, LancarRng } = ctx;
check("globals exist", !!(LancarSim && LancarBus && LancarRng));
check("no document used", typeof ctx.document === "undefined");

// Contract shape
const contract = JSON.parse(fs.readFileSync(path.join(root, "contract", "zone-state.json"), "utf8"));
const sim = LancarSim.create({ seed: 7 });
for (let i = 0; i < 900; i++) sim.step(); // 30 simulated minutes
const zs = sim.zoneState();
check("top-level keys match contract", sameKeys(zs, contract), Object.keys(zs).join(","));
check('source is "simulated"', zs.source === "simulated");
check("timestamp is +08:00 ISO", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+08:00$/.test(zs.t), zs.t);
for (const cz of contract.zones) {
  const z = (zs.zones || []).find((x) => x.id === cz.id);
  check("zone " + cz.id + " keys match", !!z && sameKeys(z, cz), z ? Object.keys(z).join(",") : "missing");
}
check("one sensor entry per zone", (zs.sensors || []).length === 4, String((zs.sensors || []).length));
for (const s of zs.sensors || []) {
  check("sensor " + s.zone + " keys match", sameKeys(s, contract.sensors[0]), Object.keys(s).join(","));
}

// Determinism: same seed, same sequence
function trace(seed, steps) {
  const s = LancarSim.create({ seed });
  const out = [];
  for (let i = 0; i < steps; i++) { s.step(); out.push(JSON.stringify(s.zoneState())); }
  return out.join("\n");
}
check("same seed gives identical 600-step sequence", trace(7, 600) === trace(7, 600));
check("different seed gives a different sequence", trace(7, 600) !== trace(8, 600));

// Headless run, repeatable, and the rush actually loads the shop
const a = LancarSim.runHeadless({ seed: 7, minutes: 90, scenario: "rush" });
const b = LancarSim.runHeadless({ seed: 7, minutes: 90, scenario: "rush" });
check("runHeadless is repeatable", JSON.stringify(a) === JSON.stringify(b), JSON.stringify(a));
for (const k of ["served", "wait_min_avg", "dirty_table_min", "standing_min", "walkouts", "kwh", "kwh_baseline"]) {
  check("metric " + k + " is a finite number", Number.isFinite(a[k]), String(a[k]));
}
const calm = LancarSim.runHeadless({ seed: 7, minutes: 90 });
check("the old scenario name still works", LancarSim.create({ seed: 7 }).scenario("lunch_rush") === true);
check("a rush serves more people than a calm run", a.served > calm.served, a.served + " vs " + calm.served);
check("kwh equals baseline when nothing is switched off", Math.abs(a.kwh - a.kwh_baseline) < 1e-6, a.kwh + " vs " + a.kwh_baseline);

// Scenario and controls
const s2 = LancarSim.create({ seed: 7 });
for (let i = 0; i < 300; i++) s2.step();
const before = s2.zoneState().zones.find((z) => z.id === "seat_a").dirty_tables;
s2.scenario("tables_dirty");
s2.step();
const after = s2.zoneState().zones.find((z) => z.id === "seat_a").dirty_tables;
check("tables_dirty raises dirty tables in seat_a", after > before, before + " -> " + after);
s2.dispatch("Dina", "clear_tables", "seat_a");
for (let i = 0; i < 300; i++) s2.step(); // 10 simulated minutes
const cleared = s2.zoneState().zones.find((z) => z.id === "seat_a").dirty_tables;
check("dispatch clears the dirty tables", cleared < after, after + " -> " + cleared);
s2.setAc("seat_b", "off");
for (let i = 0; i < 60; i++) s2.step();
const sb = s2.zoneState().sensors.find((x) => x.zone === "seat_b");
check("AC off draws 0 kW but keeps kw_baseline", sb.kw === 0 && sb.kw_baseline > 0 && sb.ac === "off", JSON.stringify(sb));
const m = s2.metrics();
check("kwh drops below baseline after AC off", m.kwh < m.kwh_baseline, m.kwh + " vs " + m.kwh_baseline);

// A crew move has a cost, and nobody on a break can be sent
const s3 = LancarSim.create({ seed: 7 });
check("someone on a break cannot be dispatched", s3.dispatch("Ben", "clear_tables", "seat_a") === false);
function drinkWait(pullBarista) {
  const s = LancarSim.create({ seed: 7, rounds: false });
  s.scenario("rush");
  for (let i = 0; i < 1500; i++) {
    if (pullBarista && i % 150 === 0) { s.scenario("tables_dirty"); s.dispatch("Dina", "clear_tables", "seat_a"); }
    s.step();
  }
  return s.metrics().drink_min_avg;
}
check("pulling a barista makes drinks slower", drinkWait(true) > drinkWait(false), drinkWait(false) + " -> " + drinkWait(true));
const wz = LancarSim.create({ seed: 7 }).zoneState().zones;
check("an empty shop has every table free", wz[2].tables_free === 6 && wz[3].tables_free === 5 && wz[1].waiting_seat === 0);

console.log(failed === 0 ? "\nALL CHECKS PASSED" : "\n" + failed + " CHECK(S) FAILED");
process.exit(failed === 0 ? 0 : 1);
