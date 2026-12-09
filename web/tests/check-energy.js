// Headless checks for web/standin/energy.js. Run from the repo root:
//   node web/tests/check-energy.js
// Hand-made zone-state logs, no DOM, no simulator.
const path = require("path");

require(path.join(__dirname, "..", "standin", "energy.js"));
const energy = globalThis.LancarEnergy;

let failed = 0;
function check(name, ok, detail) {
  console.log((ok ? "PASS " : "FAIL ") + name + (detail ? "  -> " + detail : ""));
  if (!ok) failed++;
}

// --- message factory -------------------------------------------------------
// One message every 2 simulated seconds, shop wall clock kept at +08:00.
const START_MS = Date.parse("2026-12-09T12:00:00+08:00");
const pad = (n) => String(n).padStart(2, "0");

function stamp(secondsFromStart) {
  const d = new Date(START_MS + secondsFromStart * 1000 + 8 * 3600 * 1000);
  return d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate()) + "T" +
    pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes()) + ":" + pad(d.getUTCSeconds()) + "+08:00";
}

function sensor(zone, kw, opts) {
  const o = opts || {};
  return {
    zone: zone, temp_c: o.temp_c === undefined ? 23.5 : o.temp_c, rh: 55, co2_ppm: 620,
    ac: o.ac === undefined ? "on" : o.ac, setpoint_c: o.setpoint_c === undefined ? 24 : o.setpoint_c,
    kw: o.kw === undefined ? kw : o.kw, kw_baseline: o.kw_baseline === undefined ? kw : o.kw_baseline,
  };
}

// A normal open shop: everyone is in Seating A, Seating B is empty.
function message(atSeconds, opts) {
  const o = opts || {};
  return {
    t: stamp(atSeconds),
    outlet: "demo-1",
    source: "simulated",
    zones: [
      { id: "queue", people: o.queue === undefined ? 4 : o.queue, dwell_s: 200 },
      { id: "pickup", people: o.pickup === undefined ? 3 : o.pickup, drinks_waiting: 2, waiting_seat: 0 },
      { id: "seat_a", people: o.seatA === undefined ? 5 : o.seatA, seats: 12,
        tables_free: o.freeA === undefined ? 5 : o.freeA, dirty_tables: 0 },
      { id: "seat_b", people: o.seatB === undefined ? 0 : o.seatB, seats: 10,
        tables_free: 5, dirty_tables: 0 },
    ],
    sensors: [
      sensor("queue", 1.2, o.queueSensor),
      sensor("pickup", 1.2, o.pickupSensor),
      sensor("seat_a", 1.6, o.seatASensor),
      sensor("seat_b", 1.6, o.seatBSensor),
    ],
  };
}

// n messages, 2 s apart, so the log covers (n - 1) * 2 seconds.
function log(n, opts) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(message(i * 2, opts));
  return out;
}

// Forecast: quiet all day unless an hour is given an explicit order count.
function forecast(overrides) {
  const rows = [];
  for (let hour = 6; hour <= 20; hour++) {
    rows.push({ date: "2026-12-09", hour: hour, orders: 18, low: 12, high: 24, scenario: "base" });
  }
  for (const key of Object.keys(overrides || {})) {
    const row = rows.find((r) => r.hour === Number(key));
    if (row) row.orders = overrides[key];
  }
  return rows;
}

const MINUTES = (m) => Math.round((m * 60) / 2) + 1;   // messages that span m minutes
const names = (actions) => actions.map((a) => a.zone + ":" + a.action).join(",");

// --- exports ---------------------------------------------------------------
check("LancarEnergy exists with plan, kwh and STANDIN",
  !!(energy && energy.plan && energy.kwh && energy.STANDIN === true));
check("no document used", typeof globalThis.document === "undefined");
check("plan is safe on an empty log", Array.isArray(energy.plan([], forecast())) && energy.plan([], forecast()).length === 0);

// --- kwh -------------------------------------------------------------------
const hourOfFourUnits = log(1800);                      // 1 hour at 2 s per message
const k = energy.kwh(hourOfFourUnits);
check("kwh of four units at 1.6 + 1.6 + 1.2 + 1.2 kW over 1 h is 5.6 baseline",
  k.baseline === 5.6, JSON.stringify(k));
check("kwh lancar equals baseline when nothing is switched off", k.lancar === 5.6, JSON.stringify(k));

const withSeatingBOff = log(1800, { seatBSensor: { ac: "off", kw: 0, kw_baseline: 1.6 } });
const kOff = energy.kwh(withSeatingBOff);
check("Seating B off lowers lancar but not the baseline",
  kOff.lancar < kOff.baseline && kOff.baseline === 5.6 && kOff.lancar === 4.0, JSON.stringify(kOff));
check("kwh rounds to 3 decimals",
  String(energy.kwh(log(7)).baseline).split(".")[1].length <= 3, String(energy.kwh(log(7)).baseline));
check("kwh of an empty log is zero",
  energy.kwh([]).baseline === 0 && energy.kwh([]).lancar === 0);

// --- shape of every action -------------------------------------------------
const allowed = ["close", "reopen", "eco", "off", "precool", "on"];
function wellFormed(actions) {
  return actions.every((a) => typeof a.zone === "string" && allowed.indexOf(a.action) >= 0 &&
    typeof a.setpoint_c === "number" && typeof a.reason === "string" && a.reason.length > 8);
}

// --- rule 2: close after 5 empty minutes, not after 4 ----------------------
const after4 = energy.plan(log(MINUTES(4)), forecast());
check("no close after 4 empty minutes", after4.length === 0, names(after4));

const after5 = energy.plan(log(MINUTES(5)), forecast());
check("close after 5 empty minutes", after5.length === 1 && after5[0].action === "close",
  names(after5) + " | " + (after5[0] || {}).reason);
check("close targets Seating B at 24 C", after5[0] && after5[0].zone === "seat_b" && after5[0].setpoint_c === 24);
check("close actions are well formed", wellFormed(after5));

const noRoomInA = energy.plan(log(MINUTES(6), { freeA: 2 }), forecast());
check("no close when Seating A has only 2 clean tables",
  noRoomInA.every((a) => a.action !== "close"), names(noRoomInA));

const stillBusy = energy.plan(log(MINUTES(6), { seatB: 2 }), forecast());
check("no close while Seating B still has people",
  stillBusy.every((a) => a.action !== "close"), names(stillBusy));

const alreadyClosed = energy.plan(log(MINUTES(6)), forecast(), { closed: { seat_b: true } });
check("no second close when the caller says Seating B is closed",
  alreadyClosed.every((a) => a.action !== "close"), names(alreadyClosed));

// A zone closed a few minutes ago still has its unit on. It must reopen as soon as Seating A runs short.
const tightJustClosed = energy.plan(log(MINUTES(6), { freeA: 1, seatBSensor: { ac: "on" } }), forecast(), { closed: { seat_b: true } });
check("a just-closed zone, unit still on, reopens when Seating A is tight",
  tightJustClosed.length === 1 && tightJustClosed[0].action === "reopen" && tightJustClosed[0].setpoint_c === 24, names(tightJustClosed));
const tightAndOpen = energy.plan(log(MINUTES(6), { freeA: 1, seatBSensor: { ac: "on" } }), forecast());
check("an open zone gets no reopen", tightAndOpen.every((a) => a.action !== "reopen"), names(tightAndOpen));

// --- rule 3: eco after 12 minutes -----------------------------------------
const closedLog = (minutes, opts) => log(MINUTES(minutes), Object.assign({ seatBSensor: { ac: "on" } }, opts || {}));
const closedState = { closed: { seat_b: true } };

const after11 = energy.plan(closedLog(11), forecast(), closedState);
check("no eco at 11 closed minutes", after11.every((a) => a.action !== "eco"), names(after11));

const after12 = energy.plan(closedLog(12), forecast(), closedState);
check("eco after 12 closed empty minutes",
  after12.length === 1 && after12[0].action === "eco" && after12[0].setpoint_c === 26,
  names(after12) + " | " + (after12[0] || {}).reason);

const alreadyEco = energy.plan(closedLog(12, { seatBSensor: { ac: "eco", setpoint_c: 26 } }), forecast());
check("no repeated eco when the AC is already in eco",
  alreadyEco.every((a) => a.action !== "eco"), names(alreadyEco));

// --- never off: a closed zone stays in eco however long it has been empty ---
const ecoLog = (minutes) => log(MINUTES(minutes), { seatBSensor: { ac: "eco", setpoint_c: 26, kw: 0.4 } });

const after30 = energy.plan(ecoLog(30), forecast());
check("no off after 30 empty minutes with a quiet forecast",
  after30.every((a) => a.action !== "off"), names(after30));

const after34 = energy.plan(ecoLog(34), forecast());
check("no off at the far end of the log either", after34.every((a) => a.action !== "off"), names(after34));

// --- rule 1: reopen when the forecast hour reaches 35 ---------------------
const rushNow = energy.plan(log(MINUTES(30), { seatBSensor: { ac: "eco", setpoint_c: 26 } }), forecast({ 12: 35 }));
check("reopen when the current forecast hour reaches 35 orders",
  rushNow.length === 1 && rushNow[0].action === "reopen" && rushNow[0].setpoint_c === 24,
  names(rushNow) + " | " + (rushNow[0] || {}).reason);

const rushNext = energy.plan(log(MINUTES(30), { seatBSensor: { ac: "off", kw: 0 } }), forecast({ 13: 40 }));
check("reopen when the next hour is forecast at 35+ orders",
  rushNext.length === 1 && rushNext[0].action === "reopen", names(rushNext));

const noRush = energy.plan(log(MINUTES(30), { seatBSensor: { ac: "off", kw: 0 } }), forecast({ 13: 34 }));
check("no reopen at 34 orders",
  noRush.every((a) => a.action !== "reopen"), names(noRush));

const tablesRush = energy.plan(log(MINUTES(6), { freeA: 1, seatBSensor: { ac: "eco", kw: 0.4 } }), forecast());
check("reopen when Seating A is down to 2 clean tables",
  tablesRush.length === 1 && tablesRush[0].action === "reopen" && tablesRush[0].zone === "seat_b",
  names(tablesRush) + " | " + (tablesRush[0] || {}).reason);

const alreadyOpen = energy.plan(log(MINUTES(6), { freeA: 1, seatBSensor: { ac: "on" } }), forecast());
check("no reopen when the AC is already on", alreadyOpen.length === 0, names(alreadyOpen));

// --- rule 5: comfort guard -------------------------------------------------
const hotOccupied = energy.plan(log(MINUTES(30), {
  seatB: 4, seatBSensor: { ac: "eco", setpoint_c: 26, temp_c: 27.4, kw: 0.4 },
}), forecast());
check("no eco or off while people are seated",
  hotOccupied.every((a) => a.action !== "eco" && a.action !== "off"), names(hotOccupied));
check("an occupied zone above 26 C in eco is turned back on",
  hotOccupied.length === 1 && hotOccupied[0].action === "on" && hotOccupied[0].zone === "seat_b" &&
  hotOccupied[0].setpoint_c === 24, names(hotOccupied) + " | " + (hotOccupied[0] || {}).reason);

const hotEmpty = energy.plan(log(MINUTES(12), { seatB: 0, seatBSensor: { ac: "eco", temp_c: 28.2, kw: 0.4 } }),
  forecast());
check("an empty zone above 26 C is left in eco", hotEmpty.length === 0, names(hotEmpty));

const hotSeatingA = energy.plan(log(MINUTES(4), { seatA: 6, seatASensor: { ac: "off", temp_c: 27.0, kw: 0 } }),
  forecast());
check("an occupied Seating A above 26 C is turned back on",
  hotSeatingA.length === 1 && hotSeatingA[0].zone === "seat_a" && hotSeatingA[0].action === "on",
  names(hotSeatingA));

// --- no repeated actions ---------------------------------------------------
const steadyEco = energy.plan(ecoLog(12), forecast());
check("a zone already in eco gets no new action", steadyEco.length === 0, names(steadyEco));
const steadyOff = energy.plan(log(MINUTES(40), { seatBSensor: { ac: "off", kw: 0 } }), forecast());
check("a zone already off gets no new action", steadyOff.length === 0, names(steadyOff));

// --- rule 6: nothing else is touched --------------------------------------
const quietShop = energy.plan(log(MINUTES(12), { queue: 6, pickup: 5 }), forecast());
check("queue, pickup and Seating A are never closed or set to eco",
  quietShop.every((a) => a.zone === "seat_b"), names(quietShop));

console.log(failed === 0 ? "\nALL CHECKS PASSED" : "\n" + failed + " CHECK(S) FAILED");
process.exit(failed === 0 ? 0 : 1);
